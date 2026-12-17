import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  EXPLAINER_CATALOG_CATEGORIES,
  EXPLAINER_MIT_NOTICE,
  EXPLAINER_SCENE_RENDERERS,
  EXPLAINER_STYLE_PRESETS,
  EXPLAINER_TEMPLATE_CATALOG,
  ExplainerAudioConfigSchema,
  ExplainerSceneSchema,
  ExplainerSceneTemplateIdSchema,
  ExplainerStylePresetIdSchema,
  computeExplainerDurationSec,
  getExplainerStylePreset,
  type AttachExplainerToShotRequest,
  type CreateExplainerProjectRequest,
  type ExplainerAspectRatio,
  type ExplainerAudioConfig,
  type ExplainerCatalogResponse,
  type ExplainerFps,
  type ExplainerProject,
  type ExplainerProjectMetrics,
  type ExplainerResolutionTier,
  type ExplainerScene,
  type ExplainerSceneData,
  type ExplainerSceneTemplateId,
  type ExplainerStylePresetId,
  type GenerateExplainerRequest,
  type RenderPreviewRequest,
  type RenderStartRequest,
  type Resolution,
  type ShotPromptDna,
  type SubtitlePreset,
  type UpdateExplainerProjectRequest,
} from '@shared/index';
import { resolveDataPaths } from '../db/client';
import type { RunSseHub } from '../engine/sse-hub';
import {
  assertSafePathWithin,
  burnAssSubtitlesCfr,
  createMjpegPipeEncoder,
  extractCleanLastFrame,
  probeMedia,
  renderExplainerServerFallback,
  renderMasterNle,
  resolveDimensions,
  sanitizeSlug,
  toArtifactUrl,
  toArtifactUrlIfWithin,
  transcodeWebmToCfrMp4,
  writeVietnameseAss,
  writeVietnameseSrt,
  type MjpegPipeEncoderHandle,
  type SubtitleCue,
} from './ffmpeg-service';
import {
  DualGoogleAiAdapter,
  generateVietnameseVoiceoverLive,
  recordAiAssistLog,
} from './gemini-adapter';

export const MAX_EXPLAINER_CONCURRENT_SESSIONS = 2;
export const EXPLAINER_SESSION_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const MAX_EXPLAINER_CHUNK_BYTES = 20 * 1024 * 1024; // 20 MB per chunk
export const MAX_EXPLAINER_WEBM_BYTES = 250 * 1024 * 1024; // 250 MB upload cap
export const MAX_EXPLAINER_AUDIO_BYTES = 50 * 1024 * 1024; // 50 MB audio cap

const ALLOWED_AUDIO_EXTS = new Set(['.wav', '.mp3', '.m4a', '.ogg', '.aac', '.flac']);

export class ExplainerServiceError extends Error {
  constructor(
    public readonly status: 400 | 404 | 409 | 413 | 429 | 500,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ExplainerServiceError';
  }
}

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function deriveResolutionTierFromDims(width: number, height: number): Resolution {
  const shortSide = Math.min(width, height);
  if (shortSide >= 2160) return '4k';
  if (shortSide >= 1080) return '1080p';
  if (shortSide >= 720) return '720p';
  return '360p';
}

function safeUnlinkWithinArtifacts(
  artifactsDir: string,
  paths: Array<string | null | undefined>,
): void {
  for (const candidate of paths) {
    if (!candidate || !candidate.trim()) continue;
    if (!toArtifactUrlIfWithin(artifactsDir, candidate)) continue;
    try {
      if (fs.existsSync(candidate)) {
        fs.rmSync(candidate, { force: true, recursive: true });
      }
    } catch {
      // Ignore transient Windows file locks
    }
  }
}

function normalizeScenes(rawScenes: ExplainerScene[]): ExplainerScene[] {
  return rawScenes.map((scene, idx) => ({
    ...scene,
    id: scene.id?.trim() || `sc_${crypto.randomUUID().slice(0, 8)}`,
    index: idx,
    durationSec: Math.max(2, Math.min(15, Math.round((Number(scene.durationSec) || 4) * 10) / 10)),
    seed: Number.isInteger(scene.seed) ? scene.seed : 1001 + idx * 97,
    bullets: Array.isArray(scene.bullets) ? scene.bullets.filter(Boolean).slice(0, 6) : [],
    data: scene.data ?? {},
  }));
}

// ============================================================================
// 1. Catalog & Project CRUD
// ============================================================================

export function getExplainerCatalog(): ExplainerCatalogResponse {
  return {
    stylePresets: EXPLAINER_STYLE_PRESETS,
    sceneRenderers: EXPLAINER_SCENE_RENDERERS,
    templates: EXPLAINER_TEMPLATE_CATALOG,
    categories: EXPLAINER_CATALOG_CATEGORIES,
    mitNotice: EXPLAINER_MIT_NOTICE,
  };
}

export function mapExplainerProjectRow(
  row: Record<string, unknown>,
  artifactsDir: string,
): ExplainerProject {
  const rawScenes = safeJson<ExplainerScene[]>(row.scenes_json, []);
  const scenes = rawScenes.map((s, idx) => {
    const parsed = ExplainerSceneSchema.safeParse({ ...s, index: idx });
    if (parsed.success) return parsed.data;
    return {
      id: typeof s?.id === 'string' && s.id ? s.id : `sc_${idx + 1}`,
      index: idx,
      templateId: 'hook_kinetic' as const,
      title: typeof s?.title === 'string' && s.title ? s.title : `Cảnh ${idx + 1}`,
      subtitle: typeof s?.subtitle === 'string' ? s.subtitle : '',
      eyebrow: typeof s?.eyebrow === 'string' ? s.eyebrow : '',
      bullets: Array.isArray(s?.bullets) ? s.bullets.map(String) : [],
      narrationVi: typeof s?.narrationVi === 'string' ? s.narrationVi : '',
      durationSec: Number(s?.durationSec) >= 2 ? Math.min(15, Number(s.durationSec)) : 4,
      transition: 'fade' as const,
      seed: 1001 + idx * 97,
      data: {},
    };
  });

  const aspectRatio: ExplainerAspectRatio = row.aspect_ratio === '9:16' ? '9:16' : '16:9';
  const defaultSubPreset: SubtitlePreset = aspectRatio === '9:16' ? 'tiktok_bold' : 'cinema_16_9';
  const rawAudio = safeJson<Partial<ExplainerAudioConfig>>(row.audio_config_json, {});
  const audioParsed = ExplainerAudioConfigSchema.safeParse({
    ...rawAudio,
    subtitlePreset: rawAudio.subtitlePreset ?? defaultSubPreset,
  });
  const audio: ExplainerAudioConfig = audioParsed.success
    ? audioParsed.data
    : {
        voiceoverPath: null,
        bgmPath: null,
        bgmVolumeDb: -18,
        duckBgm: true,
        normalizeLoudness: true,
        burnSubtitles: false,
        subtitlePreset: defaultSubPreset,
      };

  const outputVideoPath = row.output_video_path ? String(row.output_video_path) : null;
  const burnedVideoPath = row.burned_video_path ? String(row.burned_video_path) : null;
  const srtPath = row.srt_path ? String(row.srt_path) : null;
  const assPath = row.ass_path ? String(row.ass_path) : null;
  const metrics = safeJson<ExplainerProjectMetrics | null>(row.metrics_json, null);

  const styleParsed = ExplainerStylePresetIdSchema.safeParse(row.style_preset_id);
  const stylePresetId: ExplainerStylePresetId = styleParsed.success
    ? styleParsed.data
    : 'vox_editorial';

  const fps: ExplainerFps = Number(row.fps) === 30 ? 30 : 60;
  const resolutionTier: ExplainerResolutionTier =
    row.resolution_tier === '720p' ? '720p' : '1080p';

  return {
    id: String(row.id),
    title: String(row.title),
    topic: String(row.topic ?? ''),
    stylePresetId,
    aspectRatio,
    fps,
    resolutionTier,
    scenes,
    voiceoverPath: audio.voiceoverPath ?? null,
    voiceoverUrl: toArtifactUrlIfWithin(artifactsDir, audio.voiceoverPath ?? null),
    voiceName: audio.voiceName,
    bgmPath: audio.bgmPath ?? null,
    bgmUrl: toArtifactUrlIfWithin(artifactsDir, audio.bgmPath ?? null),
    bgmVolumeDb: audio.bgmVolumeDb,
    duckBgm: audio.duckBgm,
    normalizeLoudness: audio.normalizeLoudness,
    burnSubtitles: audio.burnSubtitles,
    subtitlePreset: audio.subtitlePreset,
    outputVideoPath,
    outputVideoUrl: toArtifactUrlIfWithin(artifactsDir, outputVideoPath),
    burnedVideoPath,
    burnedVideoUrl: toArtifactUrlIfWithin(artifactsDir, burnedVideoPath),
    srtPath,
    srtUrl: toArtifactUrlIfWithin(artifactsDir, srtPath),
    assPath,
    assUrl: toArtifactUrlIfWithin(artifactsDir, assPath),
    metrics,
    totalDurationSec: computeExplainerDurationSec(scenes),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listExplainerProjects(
  db: DatabaseSync,
  overrideDataDir?: string,
): ExplainerProject[] {
  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const rows = db
    .prepare('SELECT * FROM explainer_projects ORDER BY updated_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => mapExplainerProjectRow(r, artifactsDir));
}

export function getExplainerProject(
  db: DatabaseSync,
  id: string,
  overrideDataDir?: string,
): ExplainerProject | null {
  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const row = db
    .prepare('SELECT * FROM explainer_projects WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapExplainerProjectRow(row, artifactsDir) : null;
}

export function createExplainerProject(
  db: DatabaseSync,
  req: CreateExplainerProjectRequest,
  overrideDataDir?: string,
): ExplainerProject {
  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const template = req.templateId
    ? EXPLAINER_TEMPLATE_CATALOG.find((t) => t.id === req.templateId)
    : undefined;

  const stylePresetId: ExplainerStylePresetId =
    req.stylePresetId ?? template?.stylePresetId ?? 'vox_editorial';
  const stylePreset = getExplainerStylePreset(stylePresetId);
  const aspectRatio: ExplainerAspectRatio =
    req.aspectRatio ?? template?.defaultAspectRatio ?? stylePreset.defaultAspectRatio;
  const topic = (req.topic?.trim() || template?.starterTopic || 'Giải thích chủ đề 60fps').slice(
    0,
    500,
  );
  const title = (req.title?.trim() || template?.titleVi || topic).slice(0, 160);

  let scenes: ExplainerScene[];
  if (req.scenes && req.scenes.length > 0) {
    scenes = normalizeScenes(req.scenes);
  } else if (template) {
    scenes = normalizeScenes(
      template.starterScenes.map((sc) => ({
        ...sc,
        id: `sc_${crypto.randomUUID().slice(0, 8)}`,
        data: structuredClone(sc.data),
      })),
    );
  } else {
    scenes = normalizeScenes(
      buildSmartOfflineExplainer({
        topic,
        stylePresetId,
        aspectRatio,
        targetSceneCount: 4,
        language: 'vi-VN',
        createProject: false,
        fps: req.fps ?? 60,
        resolutionTier: req.resolutionTier ?? '1080p',
      }).scenes,
    );
  }

  const audioConfig: ExplainerAudioConfig = {
    voiceoverPath: null,
    voiceName: req.voiceName,
    bgmPath: null,
    bgmVolumeDb: req.bgmVolumeDb ?? -18,
    duckBgm: req.duckBgm ?? true,
    normalizeLoudness: req.normalizeLoudness ?? true,
    burnSubtitles: req.burnSubtitles ?? false,
    subtitlePreset: req.subtitlePreset ?? (aspectRatio === '9:16' ? 'tiktok_bold' : 'cinema_16_9'),
  };

  const id = `exp_${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO explainer_projects (
      id, title, topic, style_preset_id, aspect_ratio, fps, resolution_tier,
      scenes_json, audio_config_json, output_video_path, burned_video_path,
      srt_path, ass_path, metrics_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?)`,
  ).run(
    id,
    title,
    topic,
    stylePresetId,
    aspectRatio,
    req.fps ?? 60,
    req.resolutionTier ?? '1080p',
    JSON.stringify(scenes),
    JSON.stringify(audioConfig),
    now,
    now,
  );

  const created = db
    .prepare('SELECT * FROM explainer_projects WHERE id = ?')
    .get(id) as Record<string, unknown>;
  return mapExplainerProjectRow(created, artifactsDir);
}

export function updateExplainerProject(
  db: DatabaseSync,
  id: string,
  patch: UpdateExplainerProjectRequest,
  overrideDataDir?: string,
): ExplainerProject | null {
  const existing = getExplainerProject(db, id, overrideDataDir);
  if (!existing) return null;

  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const nextTitle = patch.title !== undefined ? patch.title.trim() || existing.title : existing.title;
  const nextTopic = patch.topic !== undefined ? patch.topic.trim() : existing.topic;
  const nextStyle = patch.stylePresetId ?? existing.stylePresetId;
  const nextAspect = patch.aspectRatio ?? existing.aspectRatio;
  const nextFps = patch.fps ?? existing.fps;
  const nextRes = patch.resolutionTier ?? existing.resolutionTier;
  const nextScenes = patch.scenes ? normalizeScenes(patch.scenes) : existing.scenes;

  // Enforce artifact path containment on any supplied voiceoverPath / bgmPath
  let nextVoPath = existing.voiceoverPath ?? null;
  if (patch.voiceoverPath !== undefined) {
    if (patch.voiceoverPath === null || !patch.voiceoverPath.trim()) {
      nextVoPath = null;
    } else {
      nextVoPath = assertSafePathWithin(artifactsDir, patch.voiceoverPath);
    }
  }
  let nextBgmPath = existing.bgmPath ?? null;
  if (patch.bgmPath !== undefined) {
    if (patch.bgmPath === null || !patch.bgmPath.trim()) {
      nextBgmPath = null;
    } else {
      nextBgmPath = assertSafePathWithin(artifactsDir, patch.bgmPath);
    }
  }

  const nextAudio: ExplainerAudioConfig = {
    voiceoverPath: nextVoPath,
    voiceName: patch.voiceName !== undefined ? patch.voiceName : existing.voiceName,
    bgmPath: nextBgmPath,
    bgmVolumeDb: patch.bgmVolumeDb ?? existing.bgmVolumeDb,
    duckBgm: patch.duckBgm ?? existing.duckBgm,
    normalizeLoudness: patch.normalizeLoudness ?? existing.normalizeLoudness,
    burnSubtitles: patch.burnSubtitles ?? existing.burnSubtitles,
    subtitlePreset: patch.subtitlePreset ?? existing.subtitlePreset,
  };

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE explainer_projects
     SET title = ?, topic = ?, style_preset_id = ?, aspect_ratio = ?, fps = ?,
         resolution_tier = ?, scenes_json = ?, audio_config_json = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    nextTitle,
    nextTopic,
    nextStyle,
    nextAspect,
    nextFps,
    nextRes,
    JSON.stringify(nextScenes),
    JSON.stringify(nextAudio),
    now,
    id,
  );

  return getExplainerProject(db, id, overrideDataDir);
}

export function deleteExplainerProject(
  db: DatabaseSync,
  id: string,
  overrideDataDir?: string,
): boolean {
  const existing = getExplainerProject(db, id, overrideDataDir);
  if (!existing) return false;

  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const projectDir = path.join(artifactsDir, 'explainer', sanitizeSlug(id, 'project'));

  db.prepare('DELETE FROM explainer_projects WHERE id = ?').run(id);

  safeUnlinkWithinArtifacts(artifactsDir, [
    existing.outputVideoPath,
    existing.burnedVideoPath,
    existing.srtPath,
    existing.assPath,
    existing.voiceoverPath,
    existing.bgmPath,
    projectDir,
  ]);
  return true;
}

export function saveExplainerAudioUpload(
  db: DatabaseSync,
  projectId: string,
  kind: 'voiceover' | 'bgm',
  fileBuffer: Buffer,
  originalFilename: string,
  overrideDataDir?: string,
): { project: ExplainerProject; filePath: string; fileUrl: string } {
  const existing = getExplainerProject(db, projectId, overrideDataDir);
  if (!existing) {
    throw new ExplainerServiceError(404, 'PROJECT_NOT_FOUND', `Explainer project "${projectId}" not found.`);
  }
  if (fileBuffer.length === 0 || fileBuffer.length > MAX_EXPLAINER_AUDIO_BYTES) {
    throw new ExplainerServiceError(
      413,
      'AUDIO_TOO_LARGE',
      `File âm thanh không hợp lệ hoặc vượt quá giới hạn 50MB.`,
    );
  }
  const ext = path.extname(originalFilename).toLowerCase() || '.wav';
  if (!ALLOWED_AUDIO_EXTS.has(ext)) {
    throw new ExplainerServiceError(
      400,
      'UNSUPPORTED_AUDIO_EXT',
      `Định dạng âm thanh "${ext}" không được hỗ trợ. Dùng .wav, .mp3, .m4a, .ogg, .aac hoặc .flac.`,
    );
  }

  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const projectDir = path.join(artifactsDir, 'explainer', sanitizeSlug(projectId, 'project'));
  fs.mkdirSync(projectDir, { recursive: true });
  const destPath = assertSafePathWithin(
    projectDir,
    path.join(projectDir, `${kind}_${Date.now()}${ext}`),
  );
  fs.writeFileSync(destPath, fileBuffer);

  const updated = updateExplainerProject(
    db,
    projectId,
    kind === 'voiceover' ? { voiceoverPath: destPath } : { bgmPath: destPath },
    overrideDataDir,
  );
  if (!updated) {
    throw new ExplainerServiceError(404, 'PROJECT_NOT_FOUND', `Explainer project "${projectId}" not found.`);
  }
  return {
    project: updated,
    filePath: destPath,
    fileUrl: toArtifactUrl(artifactsDir, destPath),
  };
}

function updateProjectOutputs(
  db: DatabaseSync,
  id: string,
  update: {
    outputVideoPath?: string | null;
    burnedVideoPath?: string | null;
    srtPath?: string | null;
    assPath?: string | null;
    metrics?: ExplainerProjectMetrics | null;
    audioPatch?: Partial<ExplainerAudioConfig>;
  },
  overrideDataDir?: string,
): ExplainerProject {
  const existing = getExplainerProject(db, id, overrideDataDir);
  if (!existing) {
    throw new ExplainerServiceError(404, 'PROJECT_NOT_FOUND', `Explainer project "${id}" not found.`);
  }

  const nextAudio: ExplainerAudioConfig = {
    voiceoverPath:
      update.audioPatch?.voiceoverPath !== undefined
        ? update.audioPatch.voiceoverPath
        : (existing.voiceoverPath ?? null),
    voiceName: update.audioPatch?.voiceName ?? existing.voiceName,
    bgmPath:
      update.audioPatch?.bgmPath !== undefined
        ? update.audioPatch.bgmPath
        : (existing.bgmPath ?? null),
    bgmVolumeDb: update.audioPatch?.bgmVolumeDb ?? existing.bgmVolumeDb,
    duckBgm: update.audioPatch?.duckBgm ?? existing.duckBgm,
    normalizeLoudness: update.audioPatch?.normalizeLoudness ?? existing.normalizeLoudness,
    burnSubtitles: update.audioPatch?.burnSubtitles ?? existing.burnSubtitles,
    subtitlePreset: update.audioPatch?.subtitlePreset ?? existing.subtitlePreset,
  };

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE explainer_projects
     SET output_video_path = ?, burned_video_path = ?, srt_path = ?, ass_path = ?,
         metrics_json = ?, audio_config_json = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    update.outputVideoPath !== undefined ? update.outputVideoPath : (existing.outputVideoPath ?? null),
    update.burnedVideoPath !== undefined ? update.burnedVideoPath : (existing.burnedVideoPath ?? null),
    update.srtPath !== undefined ? update.srtPath : (existing.srtPath ?? null),
    update.assPath !== undefined ? update.assPath : (existing.assPath ?? null),
    update.metrics !== undefined ? JSON.stringify(update.metrics) : existing.metrics ? JSON.stringify(existing.metrics) : null,
    JSON.stringify(nextAudio),
    now,
    id,
  );

  return getExplainerProject(db, id, overrideDataDir)!;
}

// ============================================================================
// 2. Subtitle Cue Extraction (.srt & UTF-8 .ass)
// ============================================================================

export function buildExplainerSubtitleCues(scenes: ExplainerScene[]): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  let cursor = 0;
  for (const sc of scenes) {
    const dur = Math.max(1.0, Math.min(15.0, Number(sc.durationSec) || 4));
    const text = (sc.narrationVi || sc.title || '').normalize('NFC').trim();
    if (text) {
      cues.push({
        startSec: Math.round(cursor * 1000) / 1000,
        endSec: Math.round((cursor + dur) * 1000) / 1000,
        text,
      });
    }
    cursor += dur;
  }
  return cues;
}

// ============================================================================
// 3. AI Script-to-Explainer Generator (Live Gemini 3.8 Flash + Rich Offline)
// ============================================================================

type ExplainerTopicDomain =
  | 'tech_ai'
  | 'finance_business'
  | 'science_space'
  | 'investigation_history'
  | 'mindset_product';

function detectExplainerDomain(topic: string, stylePresetId: ExplainerStylePresetId): ExplainerTopicDomain {
  const lower = topic.normalize('NFC').toLowerCase();
  if (/(ai|llm|agent|code|api|server|database|chip|thuật toán|lập trình|rag|gpu|ffmpeg|software|kubernetes|docker|rust|python|typescript)/i.test(lower)) {
    return 'tech_ai';
  }
  if (/(hố đen|vũ trụ|lượng tử|vật lý|hành tinh|sinh học|tế bào|dna|não bộ|khoa học|nguyên tử|trái đất|quantum|cosmos)/i.test(lower)) {
    return 'science_space';
  }
  if (/(vụ án|scandal|bí ẩn|sụp đổ|điều tra|lịch sử|chiến tranh|đế chế|thám tử|tín hiệu|hồ sơ|mất tích)/i.test(lower)) {
    return 'investigation_history';
  }
  if (/(kinh tế|tài chính|cổ phiếu|thị phần|chuỗi cung ứng|địa chính trị|bản đồ|eo biển|startup|lợi nhuận|doanh thu|ngân hàng|giá vàng|bất động sản|thuế|thương mại)/i.test(lower)) {
    return 'finance_business';
  }
  if (stylePresetId === 'bytebytego_tech' || stylePresetId === 'threeblue1brown_math') return 'tech_ai';
  if (stylePresetId === 'kurzgesagt_cosmos') return 'science_space';
  if (stylePresetId === 'fern_dossier') return 'investigation_history';
  if (stylePresetId === 'vox_editorial') return 'finance_business';
  return 'mindset_product';
}

function hydrateTemplateDataDefaults(
  templateId: ExplainerSceneTemplateId,
  topicShort: string,
  existing: ExplainerSceneData | undefined,
): ExplainerSceneData {
  const data: ExplainerSceneData = { ...(existing ?? {}) };

  if (templateId === 'bar_chart_race' && (!data.bars || data.bars.length === 0)) {
    data.bars = [
      { label: 'Mức cũ', value: 32, unit: '%' },
      { label: 'Trung bình ngành', value: 58, unit: '%' },
      { label: 'Mô hình mới', value: 94, unit: '%', highlight: true },
    ];
  }
  if (templateId === 'system_arch_flow' && (!data.nodes || data.nodes.length === 0)) {
    data.nodes = [
      { id: 'in', label: 'Đầu vào', sublabel: 'Dữ liệu gốc', x: 16, y: 50, tier: 'client' },
      { id: 'core', label: 'Lõi xử lý', sublabel: topicShort.slice(0, 18), x: 50, y: 34, tier: 'ai' },
      { id: 'store', label: 'Bộ nhớ đệm', sublabel: 'Tốc độ cao', x: 50, y: 74, tier: 'data' },
      { id: 'out', label: 'Kết quả', sublabel: '60fps Output', x: 84, y: 50, tier: 'service' },
    ];
    data.edges = [
      { from: 'in', to: 'core', label: 'Stream', animated: true },
      { from: 'core', to: 'store', label: 'Cache', animated: true },
      { from: 'core', to: 'out', label: 'Verify', animated: true },
    ];
  }
  if (templateId === 'code_terminal_diff' && (!data.codeLines || data.codeLines.length === 0)) {
    data.codeLines = [
      { text: '// Tối ưu luồng xử lý thực tế', kind: 'comment' },
      { text: '- const result = processSequential(items);', kind: 'remove' },
      { text: '+ const result = await streamPipeline(items, { fps: 60 });', kind: 'add' },
      { text: '  return verifyOutput(result);', kind: 'highlight' },
    ];
  }
  if (templateId === 'vox_map_pins' && (!data.mapPins || data.mapPins.length === 0)) {
    data.mapPins = [
      { label: 'Hà Nội', sublabel: 'Trung tâm điều phối', x: 68, y: 42, value: 'Hub #1', primary: true },
      { label: 'TP.HCM', sublabel: 'Cửa ngõ thương mại', x: 70, y: 66, value: '+28%' },
      { label: 'Singapore', sublabel: 'Kết nối khu vực', x: 64, y: 78, value: 'Trung chuyển' },
      { label: 'Tokyo', sublabel: 'Đối tác công nghệ', x: 84, y: 36, value: 'R&D' },
    ];
  }
  if (templateId === 'math_curve_graph' && !data.curveType) {
    data.curveType = 'sigmoid';
    data.curveLabel = 'Đường cong tăng trưởng';
    data.formulaText = 'f(t) = L / (1 + e⁻ᵏᵗ)';
    data.xAxisLabel = 'Thời gian';
    data.yAxisLabel = 'Hiệu quả';
  }
  if (templateId === 'algo_sort_bars' && (!data.algoValues || data.algoValues.length === 0)) {
    data.algoName = 'Phân hoạch dữ liệu';
    data.algoValues = [78, 30, 92, 44, 65, 22, 86, 51];
  }
  if (templateId === 'kurzgesagt_orbit' && (!data.orbitItems || data.orbitItems.length === 0)) {
    data.orbitCenterLabel = topicShort.slice(0, 20) || 'Hệ trung tâm';
    data.orbitItems = [
      { label: 'Lớp cốt lõi', sublabel: 'Động lực chính', radiusPct: 44 },
      { label: 'Lớp tương tác', sublabel: 'Phản hồi nhanh', radiusPct: 68 },
      { label: 'Lớp mở rộng', sublabel: 'Quy mô lớn', radiusPct: 88 },
    ];
  }
  if (templateId === 'split_compare_vs' && (!data.compareLeft || !data.compareRight)) {
    data.compareLeft = data.compareLeft ?? {
      heading: 'Cách Tiếp Cận Cũ',
      badge: 'Giới hạn cũ',
      points: ['Tốn nhiều công đoạn rời rạc', 'Thiếu dữ liệu kiểm chứng trực tiếp', 'Khó nhân bản quy mô'],
    };
    data.compareRight = data.compareRight ?? {
      heading: 'Mô Hình Tối Ưu Mới',
      badge: 'Hiệu suất cao',
      points: ['Tự động hóa khâu lặp lại', 'Minh bạch bằng số liệu thực', 'Tăng tốc 3–5 lần bền vững'],
    };
  }
  if (templateId === 'dossier_timeline' && (!data.timelineSteps || data.timelineSteps.length === 0)) {
    data.timelineSteps = [
      { yearOrTag: 'BƯỚC 01', heading: 'Khởi nguồn vấn đề', detail: 'Điểm nghẽn xuất hiện khi quy mô tăng đột biến' },
      { yearOrTag: 'BƯỚC 02', heading: 'Bước ngoặt công nghệ', detail: 'Cách tiếp cận mới đảo ngược cấu trúc chi phí', highlight: true },
      { yearOrTag: 'BƯỚC 03', heading: 'Tác động diện rộng', detail: 'Thiết lập tiêu chuẩn vận hành mới cho toàn ngành' },
    ];
  }
  if (templateId === 'bento_keynote_grid' && (!data.kpiCards || data.kpiCards.length === 0)) {
    data.kpiCards = [
      { label: 'Hiệu quả tăng', value: '3.4x', delta: 'Đo thực tế', accent: true },
      { label: 'Tiết kiệm chi phí', value: '-64%', detail: 'Tối ưu lõi' },
      { label: 'Độ chính xác', value: '99.2%', detail: 'Kiểm định tự động' },
    ];
  }

  return data;
}

export function buildSmartOfflineExplainer(req: GenerateExplainerRequest): {
  title: string;
  topic: string;
  stylePresetId: ExplainerStylePresetId;
  aspectRatio: ExplainerAspectRatio;
  scenes: ExplainerScene[];
  totalDurationSec: number;
} {
  const topicClean = req.topic.normalize('NFC').trim().replace(/\s+/g, ' ');
  const topicShort = topicClean.slice(0, 68);
  const stylePresetId = req.stylePresetId;
  const aspectRatio = req.aspectRatio;
  const count = Math.max(4, Math.min(8, req.targetSceneCount ?? 5));
  const domain = detectExplainerDomain(topicClean, stylePresetId);

  const midPoolByDomain: Record<ExplainerTopicDomain, ExplainerSceneTemplateId[]> = {
    tech_ai: [
      'system_arch_flow',
      'code_terminal_diff',
      'algo_sort_bars',
      'bar_chart_race',
      'split_compare_vs',
      'bento_keynote_grid',
    ],
    finance_business: [
      'vox_map_pins',
      'bar_chart_race',
      'bento_keynote_grid',
      'split_compare_vs',
      'dossier_timeline',
      'math_curve_graph',
    ],
    science_space: [
      'kurzgesagt_orbit',
      'math_curve_graph',
      'bar_chart_race',
      'split_compare_vs',
      'dossier_timeline',
      'bento_keynote_grid',
    ],
    investigation_history: [
      'dossier_timeline',
      'vox_map_pins',
      'bar_chart_race',
      'split_compare_vs',
      'bento_keynote_grid',
      'kurzgesagt_orbit',
    ],
    mindset_product: [
      'bento_keynote_grid',
      'split_compare_vs',
      'math_curve_graph',
      'dossier_timeline',
      'bar_chart_race',
      'kurzgesagt_orbit',
    ],
  };

  const middleTemplates = midPoolByDomain[domain];
  const chosenTemplates: ExplainerSceneTemplateId[] = ['hook_kinetic'];
  for (let i = 0; i < count - 2; i++) {
    chosenTemplates.push(middleTemplates[i % middleTemplates.length]!);
  }
  chosenTemplates.push('cta_takeaway_card');

  const scenes: ExplainerScene[] = chosenTemplates.map((templateId, idx) => {
    const id = `sc_${crypto.randomUUID().slice(0, 8)}`;
    const seed = 1200 + idx * 131 + topicClean.length * 7;
    const transition =
      idx === 0 ? 'zoom_push' : idx === chosenTemplates.length - 1 ? 'fade' : idx % 2 === 1 ? 'slide_left' : 'wipe';

    if (templateId === 'hook_kinetic') {
      return {
        id,
        index: idx,
        templateId,
        eyebrow:
          domain === 'tech_ai'
            ? 'GIẢI MÃ CÔNG NGHỆ'
            : domain === 'science_space'
              ? 'KHOA HỌC TRỰC QUAN'
              : domain === 'investigation_history'
                ? 'HỒ SƠ PHÂN TÍCH'
                : 'PHÂN TÍCH CHUYÊN SÂU',
        title: topicShort.length <= 52 ? topicShort : `${topicShort.slice(0, 49)}...`,
        subtitle: 'Bóc tách cơ chế thật bằng dữ liệu trực quan 60fps.',
        bullets: [],
        metricLabel: domain === 'finance_business' ? 'TÁC ĐỘNG THỰC' : 'TỐC ĐỘ PHÂN TÍCH',
        metricValue: domain === 'tech_ai' ? '10x NHANH HƠN' : domain === 'science_space' ? '100% TRỰC QUAN' : '+340% HIỆU QUẢ',
        narrationVi: `Điều gì thực sự nằm đằng sau ${topicShort}? Hãy cùng giải mã từng lớp dữ liệu trong chưa đầy một phút.`,
        durationSec: 3.5,
        transition,
        seed,
        data: {},
      };
    }

    if (templateId === 'cta_takeaway_card') {
      return {
        id,
        index: idx,
        templateId,
        eyebrow: '3 ĐIỂM CỐT LÕI CẦN NHỚ',
        title: `Tóm Lược: ${topicShort.slice(0, 38)}`,
        subtitle: 'Lưu lại khung phân tích này để áp dụng ngay.',
        bullets: [
          `Hiểu đúng cơ chế gốc của ${topicShort.slice(0, 36)}`,
          'Luôn kiểm chứng bằng số liệu thay vì cảm tính',
          'Kết hợp trực quan hóa 60fps để truyền đạt sắc nét',
        ],
        narrationVi: `Đó là toàn bộ bức tranh cốt lõi về ${topicShort}. Hãy lưu lại video và theo dõi để đón xem phần phân tích tiếp theo.`,
        durationSec: 3.5,
        transition,
        seed,
        data: {},
      };
    }

    const titlesByTpl: Record<ExplainerSceneTemplateId, { eyebrow: string; title: string; narration: string }> = {
      hook_kinetic: { eyebrow: '', title: topicShort, narration: topicShort },
      cta_takeaway_card: { eyebrow: '', title: topicShort, narration: topicShort },
      system_arch_flow: {
        eyebrow: 'KIẾN TRÚC VẬN HÀNH',
        title: `Cơ Chế Luồng Xử Lý Của ${topicShort.slice(0, 30)}`,
        narration: `Dữ liệu đi qua bốn tầng kiến trúc nối tiếp, loại bỏ nút thắt cổ chai và giữ độ trễ ổn định dưới tải cao.`,
      },
      code_terminal_diff: {
        eyebrow: 'THAY ĐỔI MẤU CHỐT',
        title: 'Điểm Khác Biệt Nằm Ở 3 Dòng Logic Cốt Lõi',
        narration: `Chỉ cần chuyển từ xử lý tuần tự sang luồng kiểm chứng chặt, hiệu suất và độ ổn định bật tăng rõ rệt.`,
      },
      vox_map_pins: {
        eyebrow: 'BẢN ĐỒ TƯƠNG QUAN',
        title: `Những Điểm Nút Chiến Lược Liên Quan`,
        narration: `Nhìn trên bản đồ liên kết, bốn trung tâm trọng điểm này chi phối trực tiếp dòng chảy dữ liệu và nguồn lực.`,
      },
      kurzgesagt_orbit: {
        eyebrow: 'CẤU TRÚC ĐA TẦNG',
        title: `Ba Vòng Tác Động Quanh Tâm Điểm`,
        narration: `Xung quanh yếu tố lõi là ba vòng tương tác xoay liên tục, tạo nên hiệu ứng cộng hưởng quyết định kết quả cuối.`,
      },
      math_curve_graph: {
        eyebrow: 'QUY LUẬT ĐƯỜNG CONG',
        title: 'Điểm Uốn Tạo Ra Khoảng Cách Gấp Bội',
        narration: `Giai đoạn đầu tăng chậm gần như phẳng, nhưng ngay khi vượt qua điểm uốn, đường cong bứt phá mạnh theo cấp số nhân.`,
      },
      algo_sort_bars: {
        eyebrow: 'TRỰC QUAN TỪNG BƯỚC',
        title: 'Thuật Toán Tối Ưu Hóa Thứ Tự Xử Lý',
        narration: `Mỗi nhịp so sánh loại bỏ ngay một nửa không gian dư thừa, đưa toàn bộ tập dữ liệu về trạng thái tối ưu.`,
      },
      bar_chart_race: {
        eyebrow: 'SỐ LIỆU ĐỐI CHIẾU',
        title: 'Chênh Lệch Thực Tế Khi Đo Bằng Con Số',
        narration: `Khi đặt các con số lên cùng một thước đo, mô hình mới vượt xa mặt bằng truyền thống tới gần gấp ba lần.`,
      },
      dossier_timeline: {
        eyebrow: 'DÒNG THỜI GIAN CHÍNH',
        title: 'Ba Cột Mốc Thay Đổi Cuộc Chơi',
        narration: `Lần ngược lại ba mốc thời gian then chốt, ta thấy rõ vì sao cục diện xoay chuyển nhanh đến vậy.`,
      },
      bento_keynote_grid: {
        eyebrow: 'BẢNG CHỈ SỐ NỔI BẬT',
        title: 'Những Con Số Biết Nói Quan Trọng Nhất',
        narration: `Ba chỉ số trụ cột này cho thấy sức mạnh thực sự của giải pháp khi triển khai ngoài thực tế.`,
      },
      split_compare_vs: {
        eyebrow: 'SO SÁNH ĐỐI LẬP',
        title: 'Cách Làm Cũ vs Phương Pháp Mới',
        narration: `Đặt hai cách tiếp cận cạnh nhau, ưu thế về tốc độ, độ chuẩn xác và chi phí hiện lên không thể chối cãi.`,
      },
    };

    const meta = titlesByTpl[templateId];
    return {
      id,
      index: idx,
      templateId,
      eyebrow: meta.eyebrow,
      title: meta.title,
      subtitle: '',
      bullets: [],
      narrationVi: meta.narration,
      durationSec: 4.5,
      transition,
      seed,
      data: hydrateTemplateDataDefaults(templateId, topicShort, undefined),
    };
  });

  return {
    title: topicShort,
    topic: topicClean,
    stylePresetId,
    aspectRatio,
    scenes,
    totalDurationSec: computeExplainerDurationSec(scenes),
  };
}

export async function generateExplainerScript(
  db: DatabaseSync,
  req: GenerateExplainerRequest,
  overrideDataDir?: string,
): Promise<{
  mode: 'live_gemini' | 'smart_offline';
  modelUsed: string | null;
  fallbackReason: string | null;
  title: string;
  topic: string;
  stylePresetId: ExplainerStylePresetId;
  aspectRatio: ExplainerAspectRatio;
  scenes: ExplainerScene[];
  totalDurationSec: number;
  project?: ExplainerProject;
}> {
  const startedAt = Date.now();
  const stylePreset = getExplainerStylePreset(req.stylePresetId);
  const count = Math.max(4, Math.min(8, req.targetSceneCount ?? 5));
  const adapter = new DualGoogleAiAdapter(overrideDataDir);

  let mode: 'live_gemini' | 'smart_offline' = 'smart_offline';
  let modelUsed: string | null = null;
  let fallbackReason: string | null = null;
  let title = req.topic.trim().slice(0, 80);
  let scenes: ExplainerScene[] = [];

  if (adapter.getCredentialStatus().hasGeminiApiKey) {
    const allowedTemplates = EXPLAINER_SCENE_RENDERERS.map((r) => r.id).join(', ');
    const langInstruction =
      req.language === 'en-US'
        ? 'Write concise, punchy English titles and voiceover narration.'
        : 'Viết tiêu đề, nhãn ngắn gọn và lời đọc narrationVi bằng tiếng Việt tự nhiên, sắc sảo, chuẩn dấu Unicode NFC.';

    const prompt = `Bạn là đạo diễn đồ họa giải thích 60fps phong cách ${stylePreset.name} (${stylePreset.youtubeBenchmarks.join(', ')}).
Chủ đề: "${req.topic}"
Tỉ lệ khung hình: ${req.aspectRatio}
Số cảnh yêu cầu: đúng ${count} cảnh.
${langInstruction}

QUY TẮC BẮT BUỘC:
- Cảnh đầu tiên dùng templateId "hook_kinetic", cảnh cuối dùng "cta_takeaway_card".
- Các cảnh giữa chọn đa dạng từ: ${allowedTemplates}.
- Tiêu đề tối đa 56 ký tự để không tràn khung hình ${req.aspectRatio}.
- Mỗi cảnh PHẢI có dữ liệu cụ thể trong "data" khớp với templateId:
  * bar_chart_race -> data.bars: [{label, value, unit, highlight?}] (3-5 thanh)
  * system_arch_flow -> data.nodes: [{id, label, sublabel, x(12..88), y(22..78), tier}] + data.edges: [{from, to, label, animated:true}]
  * code_terminal_diff -> data.codeLines: [{text, kind: 'context'|'add'|'remove'|'comment'|'highlight'}] (4-7 dòng ngắn)
  * vox_map_pins -> data.mapPins: [{label, sublabel, x(15..85), y(25..78), value, primary?}] (3-4 ghim)
  * math_curve_graph -> data.curveType ('exponential'|'sigmoid'|'sine_wave'|'parabola'|'bell_curve'|'compound'), data.curveLabel, data.formulaText, data.xAxisLabel, data.yAxisLabel
  * algo_sort_bars -> data.algoName, data.algoValues (8-10 số từ 15..95)
  * kurzgesagt_orbit -> data.orbitCenterLabel, data.orbitItems (3 vệ tinh có label, sublabel, radiusPct)
  * split_compare_vs -> data.compareLeft & data.compareRight ({heading, badge, points: [3 ý ngắn]})
  * dossier_timeline -> data.timelineSteps (3-4 mốc {yearOrTag, heading, detail, highlight?})
  * bento_keynote_grid -> data.kpiCards (3-4 thẻ {label, value, delta?, detail?, accent?})
- Trả về JSON thuần theo đúng cấu trúc:
{
  "title": "Tiêu đề ngắn gọn của video",
  "scenes": [
    {
      "templateId": "hook_kinetic",
      "eyebrow": "NHÃN NGẮN",
      "title": "Tiêu đề nổi bật",
      "subtitle": "Phụ đề 1 dòng",
      "bullets": ["..."],
      "metricLabel": "...",
      "metricValue": "...",
      "narrationVi": "Lời thoại đọc tự nhiên khớp thời lượng 3-5 giây",
      "durationSec": 4,
      "transition": "fade",
      "data": {}
    }
  ]
}`;

    const liveRes = await adapter.generateJsonLive<{
      title?: string;
      scenes?: Array<Record<string, unknown>>;
    }>({
      prompt,
      temperature: 0.7,
      maxOutputTokens: 4096,
    });

    if (liveRes.ok && liveRes.data && Array.isArray(liveRes.data.scenes) && liveRes.data.scenes.length >= 2) {
      const topicShort = req.topic.trim().slice(0, 68);
      const parsedScenes: ExplainerScene[] = [];
      for (let i = 0; i < Math.min(8, liveRes.data.scenes.length); i++) {
        const raw = liveRes.data.scenes[i] ?? {};
        const tplParsed = ExplainerSceneTemplateIdSchema.safeParse(raw.templateId);
        const templateId: ExplainerSceneTemplateId = tplParsed.success
          ? tplParsed.data
          : i === 0
            ? 'hook_kinetic'
            : i === liveRes.data.scenes.length - 1
              ? 'cta_takeaway_card'
              : 'bento_keynote_grid';

        const candidate = ExplainerSceneSchema.safeParse({
          id: `sc_${crypto.randomUUID().slice(0, 8)}`,
          index: i,
          templateId,
          title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 90) : `Cảnh ${i + 1}`,
          subtitle: typeof raw.subtitle === 'string' ? raw.subtitle.trim().slice(0, 140) : '',
          eyebrow: typeof raw.eyebrow === 'string' ? raw.eyebrow.trim().slice(0, 48) : '',
          bullets: Array.isArray(raw.bullets) ? raw.bullets.map(String).filter(Boolean).slice(0, 5) : [],
          metricLabel: typeof raw.metricLabel === 'string' ? raw.metricLabel.trim().slice(0, 32) : undefined,
          metricValue: typeof raw.metricValue === 'string' ? raw.metricValue.trim().slice(0, 32) : undefined,
          narrationVi: typeof raw.narrationVi === 'string' ? raw.narrationVi.trim() : '',
          durationSec:
            typeof raw.durationSec === 'number' && Number.isFinite(raw.durationSec)
              ? Math.max(2, Math.min(15, raw.durationSec))
              : 4.5,
          transition:
            raw.transition === 'cut' ||
            raw.transition === 'fade' ||
            raw.transition === 'slide_left' ||
            raw.transition === 'zoom_push' ||
            raw.transition === 'wipe'
              ? raw.transition
              : 'fade',
          seed: 1001 + i * 107,
          data: typeof raw.data === 'object' && raw.data !== null ? raw.data : {},
        });

        if (candidate.success) {
          parsedScenes.push({
            ...candidate.data,
            data: hydrateTemplateDataDefaults(templateId, topicShort, candidate.data.data),
          });
        }
      }

      if (parsedScenes.length >= 2) {
        mode = 'live_gemini';
        modelUsed = liveRes.modelUsed;
        title =
          typeof liveRes.data.title === 'string' && liveRes.data.title.trim()
            ? liveRes.data.title.trim().slice(0, 140)
            : title;
        scenes = normalizeScenes(parsedScenes);
      } else {
        fallbackReason = 'Phản hồi JSON từ Gemini không đủ số cảnh hợp lệ; đã dùng bộ sinh ngoại tuyến thông minh.';
      }
    } else {
      fallbackReason = liveRes.error || 'Không thể kết nối Gemini Live API; đã dùng bộ sinh ngoại tuyến thông minh.';
    }
  } else {
    fallbackReason = 'Chưa cấu hình GEMINI_API_KEY — đã dùng bộ sinh kịch bản Explainer ngoại tuyến thông minh.';
  }

  if (scenes.length === 0) {
    const offline = buildSmartOfflineExplainer(req);
    title = offline.title;
    scenes = offline.scenes;
  }

  const totalDurationSec = computeExplainerDurationSec(scenes);

  try {
    recordAiAssistLog(db, {
      feature: 'explainer_script_generate',
      mode: mode === 'live_gemini' ? 'live_gemini' : 'dry_run',
      entityType: 'explainer',
      entityId: req.stylePresetId,
      inputSummary: `[${req.stylePresetId} ${req.aspectRatio} ${count}sc] ${req.topic}`,
      outputSummary: `${mode} (${modelUsed ?? 'offline'}): ${scenes.length} scenes, ${totalDurationSec}s`,
      latencyMs: Date.now() - startedAt,
      estimatedCostUsd: mode === 'live_gemini' ? 0.0008 : 0,
    });
  } catch {
    // non-fatal log failure
  }

  let project: ExplainerProject | undefined;
  if (req.createProject) {
    project = createExplainerProject(
      db,
      {
        title,
        topic: req.topic,
        stylePresetId: req.stylePresetId,
        aspectRatio: req.aspectRatio,
        fps: req.fps ?? 60,
        resolutionTier: req.resolutionTier ?? '1080p',
        scenes,
        bgmVolumeDb: -18,
        duckBgm: true,
        normalizeLoudness: true,
        burnSubtitles: false,
      },
      overrideDataDir,
    );
  }

  return {
    mode,
    modelUsed,
    fallbackReason,
    title,
    topic: req.topic,
    stylePresetId: req.stylePresetId,
    aspectRatio: req.aspectRatio,
    scenes,
    totalDurationSec,
    ...(project ? { project } : {}),
  };
}

// ============================================================================
// 4. Streaming 60fps MJPEG Pipe Render Session Manager
// ============================================================================

interface ActiveRenderSession {
  sessionId: string;
  projectId: string;
  rawMp4Path: string;
  width: number;
  height: number;
  fps: 30 | 60;
  totalFrames: number;
  includeVoiceover: boolean;
  generateTts: boolean;
  voiceName?: string;
  bgmPath: string | null;
  bgmVolumeDb: number;
  duckBgm: boolean;
  normalizeLoudness: boolean;
  burnSubtitles: boolean;
  subtitlePreset: SubtitlePreset;
  encoder: MjpegPipeEncoderHandle;
  estimatedFramesReceived: number;
  chunksReceived: number;
  createdAtMs: number;
  expiresAtMs: number;
  watchdogTimer: ReturnType<typeof setTimeout>;
  finishing: boolean;
}

function countJpegSoiMarkers(buf: Buffer): number {
  let count = 0;
  for (let i = 0; i < buf.length - 1; i++) {
    if (buf[i] === 0xff && buf[i + 1] === 0xd8) {
      count++;
    }
  }
  return count;
}

export class ExplainerRenderSessionManager {
  private readonly sessions = new Map<string, ActiveRenderSession>();

  getActiveSessionCount(): number {
    return this.sessions.size;
  }

  private resetWatchdog(session: ActiveRenderSession): void {
    clearTimeout(session.watchdogTimer);
    session.expiresAtMs = Date.now() + EXPLAINER_SESSION_TTL_MS;
    session.watchdogTimer = setTimeout(() => {
      this.abortSession(session.sessionId);
    }, EXPLAINER_SESSION_TTL_MS);
    session.watchdogTimer.unref();
  }

  startSession(
    db: DatabaseSync,
    req: RenderStartRequest,
    overrideDataDir?: string,
  ): {
    sessionId: string;
    projectId: string;
    width: number;
    height: number;
    fps: 30 | 60;
    totalFrames: number;
    maxChunkBytes: number;
    expiresAt: string;
  } {
    if (this.sessions.size >= MAX_EXPLAINER_CONCURRENT_SESSIONS) {
      throw new ExplainerServiceError(
        429,
        'RENDER_CONCURRENCY_LIMIT',
        `Đang có ${this.sessions.size} phiên xuất 60fps chạy song song (tối đa ${MAX_EXPLAINER_CONCURRENT_SESSIONS}). Hãy chờ phiên hiện tại hoàn tất.`,
      );
    }

    const project = getExplainerProject(db, req.projectId, overrideDataDir);
    if (!project) {
      throw new ExplainerServiceError(
        404,
        'PROJECT_NOT_FOUND',
        `Explainer project "${req.projectId}" not found.`,
      );
    }

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const projectDir = path.join(artifactsDir, 'explainer', sanitizeSlug(project.id, 'project'));
    fs.mkdirSync(projectDir, { recursive: true });

    const sessionId = `erend_${crypto.randomUUID().slice(0, 12)}`;
    const rawMp4Path = assertSafePathWithin(projectDir, path.join(projectDir, `raw_${sessionId}.mp4`));

    let safeBgmPath = project.bgmPath ?? null;
    if (req.bgmPath !== undefined) {
      safeBgmPath =
        req.bgmPath && req.bgmPath.trim()
          ? assertSafePathWithin(artifactsDir, req.bgmPath)
          : null;
    }

    const encoder = createMjpegPipeEncoder({
      outputPath: rawMp4Path,
      width: req.width,
      height: req.height,
      fps: req.fps,
    });

    const nowMs = Date.now();
    const session: ActiveRenderSession = {
      sessionId,
      projectId: project.id,
      rawMp4Path,
      width: encoder.width,
      height: encoder.height,
      fps: encoder.fps,
      totalFrames: req.totalFrames,
      includeVoiceover: req.includeVoiceover,
      generateTts: req.generateTts,
      voiceName: req.voiceName ?? project.voiceName ?? 'Kore',
      bgmPath: safeBgmPath,
      bgmVolumeDb: req.bgmVolumeDb ?? project.bgmVolumeDb,
      duckBgm: req.duckBgm ?? project.duckBgm,
      normalizeLoudness: req.normalizeLoudness ?? project.normalizeLoudness,
      burnSubtitles: req.burnSubtitles,
      subtitlePreset: req.subtitlePreset ?? project.subtitlePreset,
      encoder,
      estimatedFramesReceived: 0,
      chunksReceived: 0,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + EXPLAINER_SESSION_TTL_MS,
      watchdogTimer: setTimeout(() => {
        this.abortSession(sessionId);
      }, EXPLAINER_SESSION_TTL_MS),
      finishing: false,
    };
    session.watchdogTimer.unref();

    this.sessions.set(sessionId, session);

    return {
      sessionId,
      projectId: project.id,
      width: session.width,
      height: session.height,
      fps: session.fps,
      totalFrames: session.totalFrames,
      maxChunkBytes: MAX_EXPLAINER_CHUNK_BYTES,
      expiresAt: new Date(session.expiresAtMs).toISOString(),
    };
  }

  async appendChunk(
    sessionId: string,
    buf: Buffer,
  ): Promise<{
    sessionId: string;
    chunkBytes: number;
    totalBytesWritten: number;
    chunksReceived: number;
    estimatedFramesReceived: number;
  }> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new ExplainerServiceError(
        404,
        'RENDER_SESSION_NOT_FOUND',
        `Phiên render "${sessionId}" không tồn tại hoặc đã hết hạn.`,
      );
    }
    if (session.finishing || session.encoder.isClosed()) {
      throw new ExplainerServiceError(
        409,
        'RENDER_SESSION_CLOSED',
        `Phiên render "${sessionId}" đã đóng và không thể nhận thêm khung hình.`,
      );
    }
    if (buf.length === 0) {
      throw new ExplainerServiceError(400, 'EMPTY_CHUNK', 'Chunk khung hình rỗng.');
    }
    if (buf.length > MAX_EXPLAINER_CHUNK_BYTES) {
      throw new ExplainerServiceError(
        413,
        'CHUNK_TOO_LARGE',
        `Chunk vượt quá giới hạn tối đa ${Math.round(MAX_EXPLAINER_CHUNK_BYTES / (1024 * 1024))}MB.`,
      );
    }

    this.resetWatchdog(session);
    await session.encoder.writeChunk(buf);
    session.chunksReceived += 1;
    session.estimatedFramesReceived += countJpegSoiMarkers(buf);

    return {
      sessionId,
      chunkBytes: buf.length,
      totalBytesWritten: session.encoder.getBytesWritten(),
      chunksReceived: session.chunksReceived,
      estimatedFramesReceived: session.estimatedFramesReceived,
    };
  }

  async finishSession(
    db: DatabaseSync,
    sessionId: string,
    overrideDataDir?: string,
  ): Promise<{
    project: ExplainerProject;
    videoUrl: string;
    burnedVideoUrl: string | null;
    srtUrl: string | null;
    assUrl: string | null;
    metrics: ExplainerProjectMetrics;
    burnedMetrics: ExplainerProjectMetrics | null;
    integratedLufs: number | null;
    voiceoverNotice: string | null;
  }> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new ExplainerServiceError(
        404,
        'RENDER_SESSION_NOT_FOUND',
        `Phiên render "${sessionId}" không tồn tại hoặc đã hết hạn.`,
      );
    }
    if (session.finishing) {
      throw new ExplainerServiceError(
        409,
        'RENDER_SESSION_FINISHING',
        `Phiên render "${sessionId}" đang được đóng gói.`,
      );
    }

    session.finishing = true;
    clearTimeout(session.watchdogTimer);

    try {
      await session.encoder.finish();
      const rawMetrics = await probeMedia(session.rawMp4Path);

      const project = getExplainerProject(db, session.projectId, overrideDataDir);
      if (!project) {
        throw new ExplainerServiceError(
          404,
          'PROJECT_NOT_FOUND',
          `Explainer project "${session.projectId}" not found.`,
        );
      }

      const { artifactsDir } = resolveDataPaths(overrideDataDir);
      const projectDir = path.join(artifactsDir, 'explainer', sanitizeSlug(project.id, 'project'));
      fs.mkdirSync(projectDir, { recursive: true });

      const stamp = Date.now();
      const cues = buildExplainerSubtitleCues(project.scenes);
      const srtPath =
        cues.length > 0
          ? writeVietnameseSrt(
              cues,
              assertSafePathWithin(projectDir, path.join(projectDir, `explainer_${stamp}.srt`)),
            )
          : null;
      const assPath =
        cues.length > 0
          ? writeVietnameseAss(
              cues,
              {
                preset: session.subtitlePreset,
                width: session.width,
                height: session.height,
              },
              assertSafePathWithin(projectDir, path.join(projectDir, `explainer_${stamp}.ass`)),
            )
          : null;

      let voiceoverPath = project.voiceoverPath && fs.existsSync(project.voiceoverPath)
        ? project.voiceoverPath
        : null;
      let voiceoverNotice: string | null = null;

      if (session.includeVoiceover && (!voiceoverPath || session.generateTts)) {
        const scriptText = project.scenes
          .map((s) => s.narrationVi.trim())
          .filter(Boolean)
          .join(' ');
        if (scriptText) {
          const ttsRes = await generateVietnameseVoiceoverLive(
            {
              text: scriptText,
              voiceName: session.voiceName || 'Kore',
            },
            overrideDataDir,
          );
          if (ttsRes.ok && ttsRes.audioBuffer) {
            const voOut = assertSafePathWithin(
              projectDir,
              path.join(projectDir, `voiceover_${stamp}.wav`),
            );
            fs.writeFileSync(voOut, ttsRes.audioBuffer);
            voiceoverPath = voOut;
          } else {
            voiceoverNotice =
              ttsRes.error ??
              'Không thể tạo giọng đọc Gemini 3.8 TTS — tiếp tục xuất video 60fps với nền âm sạch.';
          }
        }
      }

      const hasVo = Boolean(session.includeVoiceover && voiceoverPath && fs.existsSync(voiceoverPath));
      const hasBgm = Boolean(session.bgmPath && fs.existsSync(session.bgmPath));
      const needsBurn = Boolean(session.burnSubtitles && assPath && fs.existsSync(assPath));

      const cleanPath = assertSafePathWithin(
        projectDir,
        path.join(projectDir, `explainer_${session.fps}fps_${stamp}.mp4`),
      );
      const burnedPath = needsBurn
        ? assertSafePathWithin(
            projectDir,
            path.join(projectDir, `explainer_${session.fps}fps_${stamp}_burned.mp4`),
          )
        : null;

      let finalCleanMetrics = rawMetrics;
      let finalBurnedMetrics: ExplainerProjectMetrics | null = null;
      let finalBurnedPath: string | null = null;
      let integratedLufs: number | null = null;

      if (hasVo || hasBgm) {
        const shortSide = Math.min(session.width, session.height);
        const resTier: '360p' | '720p' | '1080p' =
          shortSide >= 1080 ? '1080p' : shortSide >= 720 ? '720p' : '360p';
        const aspectRatio: ExplainerAspectRatio =
          session.height > session.width ? '9:16' : '16:9';

        const nle = await renderMasterNle({
          clips: [{ path: session.rawMp4Path }],
          outputCleanPath: cleanPath,
          outputBurnedPath: burnedPath,
          aspectRatio,
          resolutionTier: resTier,
          targetFps: session.fps,
          crossfadeSec: 0,
          voiceoverPath: hasVo ? voiceoverPath : null,
          bgmPath: hasBgm ? session.bgmPath : null,
          bgmVolumeDb: session.bgmVolumeDb,
          duckBgm: session.duckBgm,
          normalizeLoudness: session.normalizeLoudness,
          assSubtitlePath: needsBurn ? assPath : null,
        });

        finalCleanMetrics = nle.metrics;
        finalBurnedPath = nle.burnedOutputPath;
        integratedLufs = nle.integratedLufs;
        if (nle.burnedMetrics) {
          finalBurnedMetrics = {
            ...nle.burnedMetrics,
            integratedLufs,
            renderMethod: 'canvas_mjpeg_pipe',
            renderedAt: new Date().toISOString(),
          };
        }
        // Remove intermediate raw file once NLE produced cleanPath
        safeUnlinkWithinArtifacts(artifactsDir, [session.rawMp4Path]);
      } else {
        fs.renameSync(session.rawMp4Path, cleanPath);
        finalCleanMetrics = await probeMedia(cleanPath);
        if (needsBurn && burnedPath && assPath) {
          const burnRes = await burnAssSubtitlesCfr({
            inputPath: cleanPath,
            outputPath: burnedPath,
            assPath,
            fps: session.fps,
            preset: 'medium',
            crf: 18,
          });
          finalBurnedPath = burnRes.outputPath;
          finalBurnedMetrics = {
            ...burnRes.metrics,
            integratedLufs: null,
            renderMethod: 'canvas_mjpeg_pipe',
            renderedAt: new Date().toISOString(),
          };
        }
      }

      const metricsPayload: ExplainerProjectMetrics = {
        ...finalCleanMetrics,
        integratedLufs,
        renderMethod: 'canvas_mjpeg_pipe',
        renderedAt: new Date().toISOString(),
      };

      const updatedProject = updateProjectOutputs(
        db,
        project.id,
        {
          outputVideoPath: cleanPath,
          burnedVideoPath: finalBurnedPath,
          srtPath,
          assPath,
          metrics: metricsPayload,
          audioPatch: {
            voiceoverPath: voiceoverPath ?? project.voiceoverPath ?? null,
            voiceName: session.voiceName,
            bgmPath: session.bgmPath,
            bgmVolumeDb: session.bgmVolumeDb,
            duckBgm: session.duckBgm,
            normalizeLoudness: session.normalizeLoudness,
            burnSubtitles: session.burnSubtitles,
            subtitlePreset: session.subtitlePreset,
          },
        },
        overrideDataDir,
      );

      return {
        project: updatedProject,
        videoUrl: toArtifactUrl(artifactsDir, cleanPath),
        burnedVideoUrl: finalBurnedPath ? toArtifactUrl(artifactsDir, finalBurnedPath) : null,
        srtUrl: srtPath ? toArtifactUrl(artifactsDir, srtPath) : null,
        assUrl: assPath ? toArtifactUrl(artifactsDir, assPath) : null,
        metrics: metricsPayload,
        burnedMetrics: finalBurnedMetrics,
        integratedLufs,
        voiceoverNotice,
      };
    } catch (err) {
      session.encoder.abort();
      throw err;
    } finally {
      this.sessions.delete(sessionId);
    }
  }

  abortSession(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    clearTimeout(session.watchdogTimer);
    session.encoder.abort();
    this.sessions.delete(sessionId);
    return true;
  }
}

export const globalExplainerRenderManager = new ExplainerRenderSessionManager();

// ============================================================================
// 5. WebM Fallback Transcode & Server-Side 60fps FFmpeg Fallback Preview
// ============================================================================

export async function transcodeExplainerWebm(
  db: DatabaseSync,
  opts: {
    fileBuffer: Buffer;
    projectId?: string;
    width: number;
    height: number;
    fps: 30 | 60;
    burnSubtitles?: boolean;
    subtitlePreset?: SubtitlePreset;
  },
  overrideDataDir?: string,
): Promise<{
  videoUrl: string;
  burnedVideoUrl: string | null;
  srtUrl: string | null;
  assUrl: string | null;
  metrics: ExplainerProjectMetrics;
  project?: ExplainerProject;
}> {
  if (opts.fileBuffer.length === 0) {
    throw new ExplainerServiceError(400, 'EMPTY_UPLOAD', 'File WebM tải lên rỗng.');
  }
  if (opts.fileBuffer.length > MAX_EXPLAINER_WEBM_BYTES) {
    throw new ExplainerServiceError(413, 'FILE_TOO_LARGE', 'File WebM vượt quá giới hạn tối đa 250MB.');
  }

  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const project = opts.projectId ? getExplainerProject(db, opts.projectId, overrideDataDir) : null;
  const folderKey = sanitizeSlug(project?.id ?? 'transcode', 'transcode');
  const outDir = path.join(artifactsDir, 'explainer', folderKey);
  fs.mkdirSync(outDir, { recursive: true });

  const stamp = Date.now();
  const tmpWebm = assertSafePathWithin(outDir, path.join(outDir, `tmp_${stamp}.webm`));
  const cleanMp4 = assertSafePathWithin(
    outDir,
    path.join(outDir, `explainer_transcode_${opts.fps}fps_${stamp}.mp4`),
  );

  fs.writeFileSync(tmpWebm, opts.fileBuffer);
  try {
    const res = await transcodeWebmToCfrMp4({
      inputPath: tmpWebm,
      outputPath: cleanMp4,
      width: opts.width,
      height: opts.height,
      fps: opts.fps,
    });

    let srtPath: string | null = null;
    let assPath: string | null = null;
    let burnedPath: string | null = null;

    if (project) {
      const cues = buildExplainerSubtitleCues(project.scenes);
      if (cues.length > 0) {
        srtPath = writeVietnameseSrt(
          cues,
          assertSafePathWithin(outDir, path.join(outDir, `explainer_${stamp}.srt`)),
        );
        assPath = writeVietnameseAss(
          cues,
          {
            preset: opts.subtitlePreset ?? project.subtitlePreset,
            width: res.metrics.width || opts.width,
            height: res.metrics.height || opts.height,
          },
          assertSafePathWithin(outDir, path.join(outDir, `explainer_${stamp}.ass`)),
        );
        if (opts.burnSubtitles) {
          const targetBurned = assertSafePathWithin(
            outDir,
            path.join(outDir, `explainer_transcode_${opts.fps}fps_${stamp}_burned.mp4`),
          );
          await burnAssSubtitlesCfr({
            inputPath: cleanMp4,
            outputPath: targetBurned,
            assPath,
            fps: opts.fps,
          });
          burnedPath = targetBurned;
        }
      }
    }

    const metrics: ExplainerProjectMetrics = {
      ...res.metrics,
      renderMethod: 'webm_transcode',
      renderedAt: new Date().toISOString(),
    };

    const updatedProject = project
      ? updateProjectOutputs(
          db,
          project.id,
          {
            outputVideoPath: cleanMp4,
            burnedVideoPath: burnedPath,
            srtPath,
            assPath,
            metrics,
          },
          overrideDataDir,
        )
      : undefined;

    return {
      videoUrl: toArtifactUrl(artifactsDir, cleanMp4),
      burnedVideoUrl: burnedPath ? toArtifactUrl(artifactsDir, burnedPath) : null,
      srtUrl: srtPath ? toArtifactUrl(artifactsDir, srtPath) : null,
      assUrl: assPath ? toArtifactUrl(artifactsDir, assPath) : null,
      metrics,
      ...(updatedProject ? { project: updatedProject } : {}),
    };
  } finally {
    safeUnlinkWithinArtifacts(artifactsDir, [tmpWebm]);
  }
}

export async function renderExplainerProjectPreview(
  db: DatabaseSync,
  projectId: string,
  req: RenderPreviewRequest = {},
  overrideDataDir?: string,
): Promise<{
  project: ExplainerProject;
  videoUrl: string;
  burnedVideoUrl: string | null;
  srtUrl: string | null;
  assUrl: string | null;
  metrics: ExplainerProjectMetrics;
  burnedMetrics: ExplainerProjectMetrics | null;
}> {
  const project = getExplainerProject(db, projectId, overrideDataDir);
  if (!project) {
    throw new ExplainerServiceError(
      404,
      'PROJECT_NOT_FOUND',
      `Explainer project "${projectId}" not found.`,
    );
  }

  const fps: 30 | 60 = req.fps ?? project.fps;
  const resolutionTier: ExplainerResolutionTier = req.resolutionTier ?? project.resolutionTier;
  const burnSubtitles = req.burnSubtitles ?? project.burnSubtitles;
  const subtitlePreset = req.subtitlePreset ?? project.subtitlePreset;
  const { width, height } = resolveDimensions(project.aspectRatio, resolutionTier);

  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const outDir = path.join(artifactsDir, 'explainer', sanitizeSlug(project.id, 'project'));
  fs.mkdirSync(outDir, { recursive: true });

  const stamp = Date.now();
  const cleanMp4 = assertSafePathWithin(
    outDir,
    path.join(outDir, `preview_${fps}fps_${stamp}.mp4`),
  );

  const cues = buildExplainerSubtitleCues(project.scenes);
  const srtPath =
    cues.length > 0
      ? writeVietnameseSrt(
          cues,
          assertSafePathWithin(outDir, path.join(outDir, `preview_${stamp}.srt`)),
        )
      : null;
  const assPath =
    cues.length > 0
      ? writeVietnameseAss(
          cues,
          { preset: subtitlePreset, width, height },
          assertSafePathWithin(outDir, path.join(outDir, `preview_${stamp}.ass`)),
        )
      : null;

  const cleanRes = await renderExplainerServerFallback({
    project,
    outputPath: cleanMp4,
    width,
    height,
    fps,
  });

  let burnedPath: string | null = null;
  let burnedMetrics: ExplainerProjectMetrics | null = null;
  if (burnSubtitles && assPath && fs.existsSync(assPath)) {
    const targetBurned = assertSafePathWithin(
      outDir,
      path.join(outDir, `preview_${fps}fps_${stamp}_burned.mp4`),
    );
    const burnRes = await burnAssSubtitlesCfr({
      inputPath: cleanMp4,
      outputPath: targetBurned,
      assPath,
      fps,
      preset: 'veryfast',
    });
    burnedPath = burnRes.outputPath;
    burnedMetrics = {
      ...burnRes.metrics,
      renderMethod: 'ffmpeg_server_preview',
      renderedAt: new Date().toISOString(),
    };
  }

  const metrics: ExplainerProjectMetrics = {
    ...cleanRes.metrics,
    renderMethod: 'ffmpeg_server_preview',
    renderedAt: new Date().toISOString(),
  };

  const updatedProject = updateProjectOutputs(
    db,
    project.id,
    {
      outputVideoPath: cleanMp4,
      burnedVideoPath: burnedPath,
      srtPath,
      assPath,
      metrics,
      audioPatch: {
        burnSubtitles,
        subtitlePreset,
      },
    },
    overrideDataDir,
  );

  return {
    project: updatedProject,
    videoUrl: toArtifactUrl(artifactsDir, cleanMp4),
    burnedVideoUrl: burnedPath ? toArtifactUrl(artifactsDir, burnedPath) : null,
    srtUrl: srtPath ? toArtifactUrl(artifactsDir, srtPath) : null,
    assUrl: assPath ? toArtifactUrl(artifactsDir, assPath) : null,
    metrics,
    burnedMetrics,
  };
}

// ============================================================================
// 6. Hybrid FlowForge Bridge: Attach 60fps Explainer Video to Episode Shot
// ============================================================================

export async function attachExplainerToEpisodeShot(
  db: DatabaseSync,
  projectId: string,
  req: AttachExplainerToShotRequest,
  sseHub?: RunSseHub,
  overrideDataDir?: string,
): Promise<{
  ok: true;
  episodeId: string;
  shotId: string;
  shotCode: string;
  shotCreated: boolean;
  takeId: string;
  takeNumber: number;
  engineTrack: 'code_explainer_60fps';
  modelId: 'explainer-canvas-60fps';
  approved: boolean;
  videoUrl: string;
  lastFrameUrl: string;
  metrics: ExplainerProjectMetrics;
}> {
  const project = getExplainerProject(db, projectId, overrideDataDir);
  if (!project) {
    throw new ExplainerServiceError(
      404,
      'PROJECT_NOT_FOUND',
      `Explainer project "${projectId}" not found.`,
    );
  }

  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const candidateSource = req.useBurnedVariant
    ? (project.burnedVideoPath || project.outputVideoPath)
    : (project.outputVideoPath || project.burnedVideoPath);

  if (!candidateSource || !fs.existsSync(candidateSource)) {
    throw new ExplainerServiceError(
      400,
      'EXPLAINER_NOT_RENDERED',
      'Dự án Explainer chưa có tệp MP4 đã xuất. Hãy xuất video 60fps hoặc chạy Render Preview trước khi gắn vào Shot.',
    );
  }
  const safeSource = assertSafePathWithin(artifactsDir, candidateSource);

  const episode = db
    .prepare('SELECT id, title FROM episodes WHERE id = ?')
    .get(req.episodeId) as { id: string; title: string } | undefined;
  if (!episode) {
    throw new ExplainerServiceError(404, 'EPISODE_NOT_FOUND', `Episode "${req.episodeId}" not found.`);
  }

  const now = new Date().toISOString();
  const approveImmediately = req.approveImmediately !== false;
  const sourceMetrics = await probeMedia(safeSource);
  const detectedResolution = deriveResolutionTierFromDims(sourceMetrics.width, sourceMetrics.height);
  const clipDur = Math.max(0.5, sourceMetrics.durationSec || project.totalDurationSec || 4);

  let targetShotId = '';
  let targetShotCode = '';
  let shotCreated = false;

  if (req.shotId) {
    const existingShot = db
      .prepare('SELECT id, episode_id, shot_code FROM shots WHERE id = ?')
      .get(req.shotId) as { id: string; episode_id: string; shot_code: string } | undefined;
    if (!existingShot) {
      throw new ExplainerServiceError(404, 'SHOT_NOT_FOUND', `Shot "${req.shotId}" not found.`);
    }
    if (existingShot.episode_id !== episode.id) {
      throw new ExplainerServiceError(
        400,
        'SHOT_EPISODE_MISMATCH',
        `Shot "${req.shotId}" does not belong to episode "${episode.id}".`,
      );
    }
    targetShotId = existingShot.id;
    targetShotCode = existingShot.shot_code;
  } else if (req.autoCreateShot !== false) {
    // Ensure episode has at least one scene
    let sceneRow = db
      .prepare('SELECT id, scene_number FROM scenes WHERE episode_id = ? ORDER BY scene_number DESC LIMIT 1')
      .get(episode.id) as { id: string; scene_number: number } | undefined;

    if (!sceneRow) {
      const newSceneId = `scn_${crypto.randomUUID().slice(0, 10)}`;
      db.prepare(
        `INSERT INTO scenes (
          id, episode_id, scene_number, location_asset_id, time_of_day, mood,
          summary, narration_text, duration_sec
        ) VALUES (?, ?, 1, NULL, 'studio', 'explainer_60fps', ?, ?, ?)`,
      ).run(
        newSceneId,
        episode.id,
        `Code Explainer 60fps: ${project.title}`,
        project.scenes.map((s) => s.narrationVi).filter(Boolean).join(' '),
        clipDur,
      );
      sceneRow = { id: newSceneId, scene_number: 1 };
    }

    const idxRow = db
      .prepare('SELECT COALESCE(MAX(shot_index), -1) AS maxIdx FROM shots WHERE episode_id = ?')
      .get(episode.id) as { maxIdx: number };
    const nextIdx = Number(idxRow.maxIdx) + 1;
    targetShotId = `shot_${crypto.randomUUID().slice(0, 10)}`;
    targetShotCode = `S${sceneRow.scene_number}_EXP${nextIdx + 1}`;

    const combinedNarration = project.scenes
      .map((s) => s.narrationVi.trim())
      .filter(Boolean)
      .join(' ');
    const stylePreset = getExplainerStylePreset(project.stylePresetId);
    const label = req.shotTitle?.trim() || project.title;

    const promptDna: ShotPromptDna = {
      subject: label,
      action: `60fps deterministic code-rendered explainer (${project.scenes.length} scenes)`,
      environment: `${stylePreset.name} motion graphics stage`,
      camera: 'static',
      lighting: 'crisp digital vector illumination',
      styleToken: `code_explainer_60fps:${project.stylePresetId}`,
      audioDirective: 'Clean stereo voiceover-ready bed',
      negativePrompt: '',
      compiledPrompt: `[Code Explainer 60fps · ${stylePreset.name}] ${label}`,
      compiledAt: now,
    };

    db.prepare(
      `INSERT INTO shots (
        id, scene_id, episode_id, shot_code, shot_index, operation_mode, model_id,
        aspect_ratio, resolution, duration_sec, audio_mode, camera_movement,
        reference_asset_ids_json, start_frame_path, end_frame_path,
        narration_vi, subtitle_text, transition_type, branch_role,
        extend_step_count, center_safe_framing, product_plate_locked,
        prompt_dna_json, status, selected_take_id, estimated_cost_usd, created_at
      ) VALUES (?, ?, ?, ?, ?, 'text_to_video', 'explainer-canvas-60fps', ?, ?, ?, 'voiceover_first', 'static', '[]', NULL, NULL, ?, ?, 'cut', 'main', 0, 1, 0, ?, ?, NULL, 0, ?)`,
    ).run(
      targetShotId,
      sceneRow.id,
      episode.id,
      targetShotCode,
      nextIdx,
      project.aspectRatio,
      detectedResolution,
      Math.max(2, Math.min(15, Math.round(clipDur * 10) / 10)),
      combinedNarration,
      label,
      JSON.stringify(promptDna),
      approveImmediately ? 'approved' : 'qa_review',
      now,
    );
    shotCreated = true;
  } else {
    const firstShot = db
      .prepare('SELECT id, shot_code FROM shots WHERE episode_id = ? ORDER BY shot_index ASC LIMIT 1')
      .get(episode.id) as { id: string; shot_code: string } | undefined;
    if (!firstShot) {
      throw new ExplainerServiceError(
        400,
        'NO_SHOT_IN_EPISODE',
        'Tập phim chưa có Shot nào. Hãy bật autoCreateShot: true để tự tạo Shot Explainer mới.',
      );
    }
    targetShotId = firstShot.id;
    targetShotCode = firstShot.shot_code;
  }

  const takeCountRow = db
    .prepare('SELECT COALESCE(MAX(take_number), 0) AS maxTake FROM render_takes WHERE shot_id = ?')
    .get(targetShotId) as { maxTake: number };
  const nextTakeNum = Number(takeCountRow.maxTake) + 1;

  const takesDir = path.join(artifactsDir, 'takes', sanitizeSlug(episode.id, 'episode'));
  fs.mkdirSync(takesDir, { recursive: true });

  const baseName = `${sanitizeSlug(targetShotCode, 'shot')}_explainer_v${nextTakeNum}_${Date.now()}`;
  const destMp4 = assertSafePathWithin(takesDir, path.join(takesDir, `${baseName}.mp4`));
  const lastFramePath = assertSafePathWithin(
    takesDir,
    path.join(takesDir, `${baseName}_last_frame.png`),
  );

  fs.copyFileSync(safeSource, destMp4);
  await extractCleanLastFrame(destMp4, lastFramePath, null);

  const copiedMetrics = await probeMedia(destMp4);
  const takeId = `take_${crypto.randomUUID().slice(0, 10)}`;
  const takeStatus = approveImmediately ? 'approved' : 'generated';

  db.prepare(
    `INSERT INTO render_takes (
      id, shot_id, take_number, engine_track, model_id, resolution, duration_sec,
      file_path, last_frame_path, status, visible_watermark_risk,
      estimated_cost_usd, flow_credits_used, audit_report_json, created_at
    ) VALUES (?, ?, ?, 'code_explainer_60fps', 'explainer-canvas-60fps', ?, ?, ?, ?, ?, 0, 0, 0, NULL, ?)`,
  ).run(
    takeId,
    targetShotId,
    nextTakeNum,
    detectedResolution,
    copiedMetrics.durationSec || clipDur,
    destMp4,
    lastFramePath,
    takeStatus,
    now,
  );

  if (approveImmediately) {
    db.prepare("UPDATE shots SET selected_take_id = ?, status = 'approved' WHERE id = ?").run(
      takeId,
      targetShotId,
    );
  } else {
    db.prepare("UPDATE shots SET status = 'qa_review' WHERE id = ?").run(targetShotId);
  }

  const videoUrl = toArtifactUrl(artifactsDir, destMp4);
  const lastFrameUrl = toArtifactUrl(artifactsDir, lastFramePath);

  sseHub?.publishBridge({
    type: 'take_ingested',
    shotId: targetShotId,
    takeId,
    payload: {
      shotCode: targetShotCode,
      episodeId: episode.id,
      videoUrl,
      lastFrameUrl,
      engineTrack: 'code_explainer_60fps',
      modelId: 'explainer-canvas-60fps',
      explainerProjectId: project.id,
    },
    timestamp: now,
  });

  if (approveImmediately) {
    sseHub?.publishBridge({
      type: 'take_approved',
      shotId: targetShotId,
      takeId,
      payload: { source: 'code_explainer_60fps', episodeId: episode.id },
      timestamp: now,
    });
  }

  sseHub?.publishBridge({
    type: 'queue_updated',
    shotId: targetShotId,
    takeId,
    payload: {
      source: 'explainer_attached',
      episodeId: episode.id,
      explainerProjectId: project.id,
    },
    timestamp: now,
  });

  return {
    ok: true,
    episodeId: episode.id,
    shotId: targetShotId,
    shotCode: targetShotCode,
    shotCreated,
    takeId,
    takeNumber: nextTakeNum,
    engineTrack: 'code_explainer_60fps',
    modelId: 'explainer-canvas-60fps',
    approved: approveImmediately,
    videoUrl,
    lastFrameUrl,
    metrics: {
      ...copiedMetrics,
      renderMethod: project.metrics?.renderMethod,
      renderedAt: now,
    },
  };
}

// ============================================================================
// 7. Standalone Deterministic HTML5 Canvas Export (window.seekTo(t))
// ============================================================================

function escapeHtmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Produces a 100% self-contained deterministic HTML5 Canvas explainer file implementing
 * `window.seekTo(tSec)` with MIT architectural attribution and zero external CDN dependencies.
 */
export function buildStandaloneExplainerHtml(project: ExplainerProject): string {
  const stylePreset = getExplainerStylePreset(project.stylePresetId);
  const { width, height } = resolveDimensions(project.aspectRatio, project.resolutionTier);
  const totalDurationSec = Math.max(1, computeExplainerDurationSec(project.scenes));
  const payload = {
    project: {
      id: project.id,
      title: project.title,
      topic: project.topic,
      stylePresetId: project.stylePresetId,
      aspectRatio: project.aspectRatio,
      fps: project.fps,
      width,
      height,
      totalDurationSec,
      scenes: project.scenes,
    },
    style: stylePreset,
  };

  return `<!DOCTYPE html>
<!--
  FlowForge Studio — Standalone Deterministic 60fps Code Explainer Export
  Project: ${escapeHtmlText(project.title)} (${escapeHtmlText(project.id)})
  Resolution: ${width}x${height} @ ${project.fps}fps | Total Duration: ${totalDurationSec}s
  Deterministic API: window.seekTo(timeSec) | window.EXPLAINER_META

  MIT Attribution Notice:
  ${EXPLAINER_MIT_NOTICE}
-->
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtmlText(project.title)} — FlowForge Explainer 60fps</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%; height: 100%; overflow: hidden;
      background: #090b10;
      font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
      display: flex; align-items: center; justify-content: center;
    }
    canvas#stage {
      max-width: 100vw; max-height: 100vh;
      width: auto; height: auto; display: block;
      box-shadow: 0 24px 80px rgba(0,0,0,0.45);
    }
    #hud {
      position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%);
      display: flex; align-items: center; gap: 10px;
      padding: 8px 14px; border-radius: 999px;
      background: rgba(15, 23, 42, 0.84); color: #f8fafc;
      backdrop-filter: blur(10px); font-size: 13px;
      border: 1px solid rgba(255,255,255,0.14);
    }
    #hud.hidden { display: none; }
    #hud button {
      background: #ff5a1f; color: #fff; border: 0; border-radius: 999px;
      padding: 5px 12px; font-weight: 600; cursor: pointer;
    }
    #hud input[type="range"] { width: 220px; accent-color: #ff5a1f; }
  </style>
</head>
<body>
  <canvas id="stage" width="${width}" height="${height}"></canvas>
  <div id="hud">
    <button id="playBtn" type="button">Play</button>
    <input id="scrubber" type="range" min="0" max="${totalDurationSec}" step="0.016" value="0" />
    <span id="timeLabel">0.00s / ${totalDurationSec.toFixed(2)}s</span>
  </div>
  <script>
    const PAYLOAD = ${safeInlineJson(payload)};
    const { project, style } = PAYLOAD;
    const canvas = document.getElementById('stage');
    const ctx = canvas.getContext('2d');
    const hud = document.getElementById('hud');
    const playBtn = document.getElementById('playBtn');
    const scrubber = document.getElementById('scrubber');
    const timeLabel = document.getElementById('timeLabel');

    if (new URLSearchParams(location.search).get('capture') === '1') {
      hud.classList.add('hidden');
    }

    function mulberry32(seed) {
      let a = seed >>> 0;
      return function() {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    function clamp01(v) { return Math.max(0, Math.min(1, v)); }
    function easeOutCubic(t) { const x = clamp01(t); return 1 - Math.pow(1 - x, 3); }

    function wrapLines(text, maxW) {
      const words = String(text || '').split(/\\s+/).filter(Boolean);
      const lines = [];
      let cur = '';
      for (const w of words) {
        const next = cur ? cur + ' ' + w : w;
        if (ctx.measureText(next).width <= maxW || !cur) {
          cur = next;
        } else {
          lines.push(cur);
          cur = w;
        }
      }
      if (cur) lines.push(cur);
      return lines;
    }

    const timeline = [];
    let cursor = 0;
    for (const sc of project.scenes) {
      const d = Math.max(1, Number(sc.durationSec) || 4);
      timeline.push({ scene: sc, start: cursor, end: cursor + d, dur: d });
      cursor += d;
    }
    const totalDur = Math.max(1, cursor);

    window.EXPLAINER_META = {
      id: project.id,
      title: project.title,
      width: project.width,
      height: project.height,
      fps: project.fps,
      totalDurationSec: totalDur,
      sceneCount: timeline.length,
    };

    function drawBackground(w, h, seed, localT) {
      const p = style.palette;
      ctx.fillStyle = p.bg;
      ctx.fillRect(0, 0, w, h);

      ctx.save();
      ctx.strokeStyle = p.gridColor;
      ctx.lineWidth = 1;
      const step = Math.round(Math.min(w, h) * 0.06);
      for (let x = step; x < w; x += step) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      }
      for (let y = step; y < h; y += step) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }

      if (style.bgStyle === 'starfield_cosmos') {
        const rng = mulberry32(seed);
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        for (let i = 0; i < 42; i++) {
          const sx = rng() * w;
          const sy = rng() * h;
          const r = 0.8 + rng() * 2.2;
          const alpha = 0.25 + 0.55 * Math.abs(Math.sin(localT * 1.4 + i));
          ctx.globalAlpha = alpha;
          ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.restore();
    }

    function drawSceneContent(sc, p, w, h, prog) {
      const padX = Math.round(w * 0.075);
      const bodyTop = Math.round(h * 0.34);
      const bodyH = Math.round(h * 0.54);
      const bodyW = w - padX * 2;
      const accent = sc.accentColor || p.accent;
      const data = sc.data || {};
      const e = easeOutCubic(prog);

      if (sc.templateId === 'bar_chart_race' && Array.isArray(data.bars) && data.bars.length) {
        const bars = data.bars.slice(0, 6);
        const maxVal = Math.max(1, ...bars.map(b => Math.abs(Number(b.value) || 0)));
        const rowH = Math.min(72, Math.floor(bodyH / bars.length) - 14);
        bars.forEach((b, i) => {
          const y = bodyTop + i * (rowH + 14);
          const ratio = clamp01((Number(b.value) || 0) / maxVal) * easeOutCubic(prog * 1.25 - i * 0.08);
          ctx.fillStyle = p.surface;
          ctx.fillRect(padX, y, bodyW, rowH);
          ctx.fillStyle = b.highlight ? accent : p.accent2;
          ctx.fillRect(padX, y, Math.max(12, bodyW * 0.72 * ratio), rowH);
          ctx.fillStyle = p.ink;
          ctx.font = '600 ' + Math.round(rowH * 0.36) + 'px ' + style.typography.bodyFont;
          ctx.fillText(String(b.label || ''), padX + 16, y + rowH * 0.62);
          ctx.fillText(String(b.value) + (b.unit ? ' ' + b.unit : ''), padX + bodyW - 140, y + rowH * 0.62);
        });
        return;
      }

      if (sc.templateId === 'bento_keynote_grid' && Array.isArray(data.kpiCards) && data.kpiCards.length) {
        const cards = data.kpiCards.slice(0, 4);
        const cols = w >= h ? Math.min(2, cards.length) : 1;
        const rows = Math.ceil(cards.length / cols);
        const gap = 18;
        const cw = (bodyW - gap * (cols - 1)) / cols;
        const ch = (bodyH - gap * (rows - 1)) / rows;
        cards.forEach((card, i) => {
          const col = i % cols;
          const row = Math.floor(i / cols);
          const cx = padX + col * (cw + gap);
          const cy = bodyTop + row * (ch + gap) + (1 - easeOutCubic(prog * 1.3 - i * 0.1)) * 28;
          ctx.fillStyle = card.accent ? accent : p.surface;
          ctx.fillRect(cx, cy, cw, ch);
          ctx.fillStyle = card.accent ? '#ffffff' : p.muted;
          ctx.font = '600 20px ' + style.typography.bodyFont;
          ctx.fillText(String(card.label || ''), cx + 22, cy + 38);
          ctx.fillStyle = card.accent ? '#ffffff' : p.ink;
          ctx.font = '800 ' + Math.round(Math.min(48, ch * 0.34)) + 'px ' + style.typography.displayFont;
          ctx.fillText(String(card.value || ''), cx + 22, cy + ch * 0.68);
        });
        return;
      }

      if (sc.templateId === 'code_terminal_diff' && Array.isArray(data.codeLines) && data.codeLines.length) {
        ctx.fillStyle = '#0d1117';
        ctx.fillRect(padX, bodyTop, bodyW, bodyH);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.strokeRect(padX, bodyTop, bodyW, bodyH);
        const lines = data.codeLines.slice(0, 8);
        const lh = Math.min(44, Math.floor((bodyH - 40) / Math.max(1, lines.length)));
        ctx.font = '500 ' + Math.max(16, Math.round(lh * 0.52)) + 'px ' + style.typography.monoFont;
        const visibleCount = Math.ceil(lines.length * e);
        for (let i = 0; i < visibleCount; i++) {
          const ln = lines[i];
          const ly = bodyTop + 34 + i * lh;
          ctx.fillStyle = ln.kind === 'add' ? '#34d399' : ln.kind === 'remove' ? '#fb7185' : ln.kind === 'comment' ? '#8b949e' : '#f0f6fc';
          ctx.fillText(String(ln.text || ''), padX + 24, ly);
        }
        return;
      }

      // Generic structured bullets / metric hero card for remaining layouts
      ctx.fillStyle = p.surface;
      ctx.fillRect(padX, bodyTop, bodyW, bodyH);
      ctx.fillStyle = accent;
      ctx.fillRect(padX, bodyTop, 8, bodyH);
      let y = bodyTop + 48;
      if (sc.metricValue) {
        ctx.fillStyle = accent;
        ctx.font = '800 ' + Math.round(Math.min(w, h) * 0.085) + 'px ' + style.typography.displayFont;
        ctx.fillText(String(sc.metricValue), padX + 36, y + 36);
        y += Math.round(Math.min(w, h) * 0.11);
      }
      const bullets = Array.isArray(sc.bullets) && sc.bullets.length ? sc.bullets : (sc.narrationVi ? [sc.narrationVi] : []);
      ctx.fillStyle = p.ink;
      ctx.font = '500 ' + Math.round(Math.min(w, h) * 0.032) + 'px ' + style.typography.bodyFont;
      for (const b of bullets.slice(0, 4)) {
        const wrapped = wrapLines('• ' + b, bodyW - 72);
        for (const wl of wrapped.slice(0, 2)) {
          ctx.fillText(wl, padX + 36, y);
          y += Math.round(Math.min(w, h) * 0.048);
        }
      }
    }

    function renderAt(tSec) {
      const t = Math.max(0, Math.min(totalDur, Number(tSec) || 0));
      let active = timeline[timeline.length - 1];
      for (const entry of timeline) {
        if (t >= entry.start && t <= entry.end) { active = entry; break; }
      }
      const sc = active.scene;
      const localT = Math.max(0, t - active.start);
      const prog = clamp01(localT / Math.max(0.1, active.dur));
      const p = style.palette;
      const w = canvas.width;
      const h = canvas.height;
      const padX = Math.round(w * 0.075);

      drawBackground(w, h, sc.seed || 1001, localT);

      const accent = sc.accentColor || p.accent;
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, Math.round(w * (t / totalDur)), 8);

      ctx.fillStyle = accent;
      ctx.font = '700 ' + Math.round(Math.min(w, h) * 0.025) + 'px ' + style.typography.bodyFont;
      ctx.fillText(String(sc.eyebrow || style.name).toUpperCase(), padX, Math.round(h * 0.12));

      ctx.fillStyle = p.ink;
      const titleSize = Math.round(Math.min(w, h) * 0.056);
      ctx.font = '800 ' + titleSize + 'px ' + style.typography.displayFont;
      const titleLines = wrapLines(sc.title || project.title, w - padX * 2).slice(0, 2);
      titleLines.forEach((ln, idx) => {
        ctx.fillText(ln, padX, Math.round(h * 0.20) + idx * (titleSize + 10));
      });

      drawSceneContent(sc, p, w, h, prog);

      scrubber.value = String(t);
      timeLabel.textContent = t.toFixed(2) + 's / ' + totalDur.toFixed(2) + 's';
    }

    let playing = false;
    let currentT = 0;
    let lastTs = 0;

    window.seekTo = function(tSec) {
      playing = false;
      playBtn.textContent = 'Play';
      hud.classList.add('hidden');
      currentT = Math.max(0, Math.min(totalDur, Number(tSec) || 0));
      renderAt(currentT);
      return currentT;
    };

    function tick(ts) {
      if (!playing) return;
      if (!lastTs) lastTs = ts;
      const dt = (ts - lastTs) / 1000;
      lastTs = ts;
      currentT += dt;
      if (currentT >= totalDur) {
        currentT = 0;
      }
      renderAt(currentT);
      requestAnimationFrame(tick);
    }

    playBtn.addEventListener('click', () => {
      playing = !playing;
      playBtn.textContent = playing ? 'Pause' : 'Play';
      lastTs = 0;
      if (playing) requestAnimationFrame(tick);
    });
    scrubber.addEventListener('input', () => {
      playing = false;
      playBtn.textContent = 'Play';
      currentT = Number(scrubber.value) || 0;
      renderAt(currentT);
    });

    renderAt(0);
  </script>
</body>
</html>`;
}
