import type {
  AttachExplainerToShotRequest,
  BridgeQueueItem,
  ChannelTreeNode,
  CreateExplainerProjectRequest,
  ExplainerAspectRatio,
  ExplainerCatalogResponse,
  ExplainerFps,
  ExplainerProject,
  ExplainerProjectMetrics,
  ExplainerScene,
  ExplainerStylePresetId,
  GenerateExplainerRequest,
  RenderPreviewRequest,
  RenderStartRequest,
  Shot,
  SubtitlePreset,
  UpdateExplainerProjectRequest,
} from '@shared/index';

export class ExplainerApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: unknown;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = 'ExplainerApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (
    init?.body &&
    !(init.body instanceof FormData) &&
    !(init.body instanceof Uint8Array) &&
    !(init.body instanceof ArrayBuffer) &&
    !(init.body instanceof Blob) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let parsed: unknown = null;
  if (text.trim().length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!res.ok) {
    const errObj =
      parsed && typeof parsed === 'object'
        ? (parsed as { error?: string; message?: string; code?: string })
        : null;
    const msg =
      errObj?.error ||
      errObj?.message ||
      `Yêu cầu Explainer thất bại (${res.status} ${res.statusText})`;
    throw new ExplainerApiError(msg, res.status, errObj?.code, parsed);
  }

  return parsed as T;
}

// ============================================================================
// Response Types matching server/routes/explainer.ts & explainer-service.ts
// ============================================================================

export interface GenerateExplainerResponse {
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
}

export interface UploadExplainerAudioResponse {
  ok: true;
  kind: 'voiceover' | 'bgm';
  project: ExplainerProject;
  filePath: string;
  fileUrl: string;
}

export interface StartExplainerRenderResponse {
  sessionId: string;
  projectId: string;
  width: number;
  height: number;
  fps: 30 | 60;
  totalFrames: number;
  maxChunkBytes: number;
  expiresAt: string;
}

export interface UploadExplainerChunkResponse {
  ok: true;
  sessionId: string;
  chunkBytes: number;
  totalBytesWritten: number;
  chunksReceived: number;
  estimatedFramesReceived: number;
}

export interface FinishExplainerRenderResponse {
  ok: true;
  project: ExplainerProject;
  videoUrl: string;
  burnedVideoUrl: string | null;
  srtUrl: string | null;
  assUrl: string | null;
  metrics: ExplainerProjectMetrics;
  burnedMetrics: ExplainerProjectMetrics | null;
  integratedLufs: number | null;
  voiceoverNotice: string | null;
}

export interface AbortExplainerRenderResponse {
  ok: true;
  aborted: boolean;
}

export interface TranscodeExplainerWebmOptions {
  file: Blob | File;
  projectId?: string;
  width: number;
  height: number;
  fps: ExplainerFps;
  burnSubtitles?: boolean;
  subtitlePreset?: SubtitlePreset;
}

export interface TranscodeExplainerWebmResponse {
  ok: true;
  videoUrl: string;
  burnedVideoUrl: string | null;
  srtUrl: string | null;
  assUrl: string | null;
  metrics: ExplainerProjectMetrics;
  project?: ExplainerProject;
}

export interface RenderExplainerServerPreviewResponse {
  ok: true;
  project: ExplainerProject;
  videoUrl: string;
  burnedVideoUrl: string | null;
  srtUrl: string | null;
  assUrl: string | null;
  metrics: ExplainerProjectMetrics;
  burnedMetrics: ExplainerProjectMetrics | null;
}

export interface AttachExplainerToShotResponse {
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
}

export interface BridgeEpisodeOption {
  episodeId: string;
  episodeTitle: string;
  episodeNumber: number;
  seriesTitle: string;
  channelName: string;
  aspectRatio: string;
  status: string;
}

// ============================================================================
// Explainer Studio API Client Functions
// ============================================================================

export async function getExplainerCatalog(): Promise<ExplainerCatalogResponse> {
  return fetchJson<ExplainerCatalogResponse>('/api/explainer/catalog');
}

export async function listExplainerProjects(): Promise<ExplainerProject[]> {
  const res = await fetchJson<{ projects: ExplainerProject[] }>('/api/explainer/projects');
  return Array.isArray(res.projects) ? res.projects : [];
}

export async function createExplainerProject(
  payload: Partial<CreateExplainerProjectRequest>,
): Promise<ExplainerProject> {
  const res = await fetchJson<{ project: ExplainerProject }>('/api/explainer/projects', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.project;
}

export async function getExplainerProject(projectId: string): Promise<ExplainerProject> {
  const res = await fetchJson<{ project: ExplainerProject }>(
    `/api/explainer/projects/${encodeURIComponent(projectId)}`,
  );
  return res.project;
}

export async function updateExplainerProject(
  projectId: string,
  patch: UpdateExplainerProjectRequest,
): Promise<ExplainerProject> {
  const res = await fetchJson<{ project: ExplainerProject }>(
    `/api/explainer/projects/${encodeURIComponent(projectId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
  );
  return res.project;
}

export async function deleteExplainerProject(
  projectId: string,
): Promise<{ deleted: boolean; id: string }> {
  return fetchJson<{ deleted: boolean; id: string }>(
    `/api/explainer/projects/${encodeURIComponent(projectId)}`,
    { method: 'DELETE' },
  );
}

export async function generateExplainerProject(
  payload: Partial<GenerateExplainerRequest> & { topic: string },
): Promise<GenerateExplainerResponse> {
  return fetchJson<GenerateExplainerResponse>('/api/explainer/generate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function uploadExplainerAudio(
  projectId: string,
  kind: 'voiceover' | 'bgm',
  file: File,
): Promise<UploadExplainerAudioResponse> {
  const form = new FormData();
  form.append('kind', kind);
  form.append('file', file);
  return fetchJson<UploadExplainerAudioResponse>(
    `/api/explainer/projects/${encodeURIComponent(projectId)}/audio`,
    {
      method: 'POST',
      body: form,
    },
  );
}

export async function startExplainerRender(
  payload: RenderStartRequest,
  signal?: AbortSignal,
): Promise<StartExplainerRenderResponse> {
  return fetchJson<StartExplainerRenderResponse>('/api/explainer/render/start', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
}

export async function uploadExplainerRenderChunk(
  sessionId: string,
  chunk: Uint8Array,
  signal?: AbortSignal,
): Promise<UploadExplainerChunkResponse> {
  const copy = new Uint8Array(chunk.byteLength);
  copy.set(chunk);
  const blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
  return fetchJson<UploadExplainerChunkResponse>(
    `/api/explainer/render/${encodeURIComponent(sessionId)}/chunk`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
      },
      body: blob,
      signal,
    },
  );
}

export async function finishExplainerRender(
  sessionId: string,
  signal?: AbortSignal,
): Promise<FinishExplainerRenderResponse> {
  return fetchJson<FinishExplainerRenderResponse>(
    `/api/explainer/render/${encodeURIComponent(sessionId)}/finish`,
    {
      method: 'POST',
      signal,
    },
  );
}

export async function abortExplainerRender(
  sessionId: string,
): Promise<AbortExplainerRenderResponse> {
  return fetchJson<AbortExplainerRenderResponse>(
    `/api/explainer/render/${encodeURIComponent(sessionId)}/abort`,
    { method: 'POST' },
  );
}

export async function transcodeExplainerWebm(
  opts: TranscodeExplainerWebmOptions,
): Promise<TranscodeExplainerWebmResponse> {
  const form = new FormData();
  const filename = opts.file instanceof File ? opts.file.name : 'explainer.webm';
  form.append('file', opts.file, filename);
  form.append('width', String(opts.width));
  form.append('height', String(opts.height));
  form.append('fps', String(opts.fps));
  if (opts.projectId) form.append('projectId', opts.projectId);
  if (opts.burnSubtitles !== undefined) {
    form.append('burnSubtitles', String(opts.burnSubtitles));
  }
  if (opts.subtitlePreset) {
    form.append('subtitlePreset', opts.subtitlePreset);
  }
  return fetchJson<TranscodeExplainerWebmResponse>('/api/explainer/render/transcode', {
    method: 'POST',
    body: form,
  });
}

export async function renderExplainerServerPreview(
  projectId: string,
  payload: RenderPreviewRequest = {},
): Promise<RenderExplainerServerPreviewResponse> {
  return fetchJson<RenderExplainerServerPreviewResponse>(
    `/api/explainer/projects/${encodeURIComponent(projectId)}/render-preview`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export async function attachExplainerToShot(
  projectId: string,
  payload: AttachExplainerToShotRequest,
): Promise<AttachExplainerToShotResponse> {
  return fetchJson<AttachExplainerToShotResponse>(
    `/api/explainer/projects/${encodeURIComponent(projectId)}/attach-to-shot`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export function getExplainerHtmlExportUrl(projectId: string): string {
  return `/api/explainer/projects/${encodeURIComponent(projectId)}/export-html`;
}

// ============================================================================
// Lightweight Hybrid Bridge Helpers (Episodes & Shots Picker)
// ============================================================================

export async function fetchBridgeEpisodes(): Promise<BridgeEpisodeOption[]> {
  const res = await fetchJson<{ channels?: ChannelTreeNode[] } | ChannelTreeNode[]>('/api/channels');
  const channels = Array.isArray(res) ? res : Array.isArray(res?.channels) ? res.channels : [];
  const options: BridgeEpisodeOption[] = [];

  for (const ch of channels) {
    for (const ser of ch.series ?? []) {
      for (const ep of ser.episodes ?? []) {
        options.push({
          episodeId: ep.id,
          episodeTitle: ep.title,
          episodeNumber: ep.episodeNumber,
          seriesTitle: ser.title,
          channelName: ch.name,
          aspectRatio: ch.defaultAspectRatio ?? '16:9',
          status: ep.status,
        });
      }
    }
  }
  return options;
}

export async function fetchEpisodeShotsForBridge(episodeId: string): Promise<Shot[]> {
  if (!episodeId) return [];
  const res = await fetchJson<{ shots?: Shot[]; items?: Shot[] } | Shot[]>(
    `/api/episodes/${encodeURIComponent(episodeId)}/shots`,
  );
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.shots)) return res.shots;
  if (Array.isArray(res?.items)) return res.items;
  return [];
}

export async function fetchBridgeQueueSnapshot(): Promise<BridgeQueueItem[]> {
  const res = await fetchJson<{ queue?: BridgeQueueItem[]; items?: BridgeQueueItem[] } | BridgeQueueItem[]>(
    '/api/bridge/queue',
  );
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.queue)) return res.queue;
  if (Array.isArray(res?.items)) return res.items;
  return [];
}
