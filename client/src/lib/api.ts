import type {
  AiAssistLog,
  AntigravityAnimateScenesRequest,
  AntigravityIngestRequest,
  AntigravityIngestResponse,
  AntigravityProductionMode,
  AntigravityPromptPackResponse,
  ApplyRetakeRequest,
  ApplyRetakeResponse,
  AuditTakeRequest,
  AutopilotCommitRequest,
  AutopilotCommitResponse,
  AutopilotExternalPromptRequest,
  AutopilotExternalPromptResponse,
  AutopilotGenerateImageRequest,
  AutopilotGenerateImageResponse,
  AutopilotParseImportRequest,
  AutopilotPlanRequest,
  AutopilotPlanResponse,
  AutopilotRewriteShotRequest,
  AutopilotRewriteShotResponse,
  BatchRun,
  BibleAsset,
  BridgeQueueItem,
  CaseAdvisorQuiz,
  CaseBlueprint,
  CaseId,
  CaseRecommendationResult,
  Channel,
  ChannelTreeNode,
  ClearDemoResponse,
  ComplianceAuditRequest,
  ComplianceAuditResult,
  ContinuityAuditRubric,
  CreateBibleAssetRequest,
  CreateChannelRequest,
  CreateDistributionJobRequest,
  CreateEpisodeRequest,
  CreateEpisodeShotRequest,
  CreateSeriesRequest,
  CreateVisualBibleRequest,
  DistributionJob,
  EconomicsRequest,
  Episode,
  EpisodeStateDiffResponse,
  ExtensionStatusResponse,
  ExtensionTokenRevealResponse,
  ExtractReferenceDnaRequest,
  FlowFolderImportRequest,
  FlowImportResponse,
  GenerateBgmRequest,
  GenerateBgmResponse,
  GenerateFreeVietnameseVoRequest,
  GenerateFreeVietnameseVoResponse,
  GenerateVoiceoverRequest,
  GenerateVoiceoverResponse,
  HealthResponse,
  HookApplyRequest,
  HookDiagnoseRequest,
  HookDiagnosis,
  InstantiateCaseRequest,
  LongFormScriptSplitRequest,
  MaskedSettingsResponse,
  NextEpisodeContextResponse,
  NoGoTrap,
  PostMortemRequest,
  PostMortemResponse,
  PromptValidateRepairRequest,
  PromptValidateRepairResponse,
  ReassignTakeRequest,
  ReassignTakeResponse,
  ReferenceShotDnaResponse,
  RenderFinishingRequest,
  RenderFinishingResponse,
  RenderTake,
  ResumeRunRequest,
  RunDetailResponse,
  SaveWorkflowRequest,
  SelectTakeResponse,
  Series,
  SeriesEconomicsResult,
  Shot,
  SliceGridRequest,
  SliceGridResponse,
  StartBatchRunRequest,
  StartRunRequest,
  TrimTakeRequest,
  TrimTakeResponse,
  UndoIngestResponse,
  UpdateBibleAssetRequest,
  UpdateChannelRequest,
  UpdateEpisodeRequest,
  UpdateSeriesRequest,
  UpdateSettingsRequest,
  UpdateShotRequest,
  UpdateVisualBibleRequest,
  UploadEpisodeAudioResponse,
  VisualBible,
  WorkflowRecord,
  WorkflowRun,
} from '@shared/index';

export class ApiError extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...init,
    headers,
  });

  const text = await res.text();
  let data: unknown = null;
  if (text.trim().length > 0) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const errObj = (data && typeof data === 'object' ? data : null) as
      | { error?: string; message?: string }
      | null;
    const message =
      errObj?.error || errObj?.message || `Yêu cầu thất bại (${res.status} ${res.statusText})`;
    throw new ApiError(message, res.status, data);
  }

  return data as T;
}

function unwrapArray<T>(payload: unknown, keys: string[]): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    for (const key of keys) {
      if (Array.isArray(rec[key])) {
        return rec[key] as T[];
      }
    }
  }
  return [];
}

function unwrapObject<T>(payload: unknown, keys: string[]): T {
  if (payload && typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    for (const key of keys) {
      if (rec[key] !== undefined && rec[key] !== null) {
        return rec[key] as T;
      }
    }
  }
  return payload as T;
}

export async function downloadBlob(url: string, fallbackFilename: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) {
    const txt = await res.text();
    throw new ApiError(txt || `Tải tệp thất bại (${res.status})`, res.status);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') ?? '';
  const match = /filename\*?=(?:UTF-8''|")?([^";]+)/i.exec(disposition);
  const filename = match?.[1] ? decodeURIComponent(match[1].replace(/"/g, '')) : fallbackFilename;

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

/**
 * Safely resolves a local data path or already-prefixed `/api/artifacts/...` URL
 * so `<video>`, `<img>`, and download links work across Windows and POSIX paths.
 */
export function resolveArtifactUrl(rawPath?: string | null): string {
  if (!rawPath) return '';
  if (rawPath.startsWith('http://') || rawPath.startsWith('https://') || rawPath.startsWith('/api/')) {
    return rawPath;
  }
  const normalized = rawPath.replace(/\\/g, '/');
  const match =
    /(?:^|\/)data\/artifacts\/(.+)$/i.exec(normalized) ??
    /(?:^|\/)artifacts\/(.+)$/i.exec(normalized) ??
    /(?:^|\/)data\/(.+)$/i.exec(normalized);
  const stripped = match
    ? match[1]!
    : normalized.replace(/^[A-Za-z]:\//, '').replace(/^\/+/, '').replace(/^data\//i, '');
  return `/api/artifacts/${stripped
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/')}`;
}

export interface BibleWithAssets extends VisualBible {
  assets: BibleAsset[];
}

export interface CasesCatalogResponse {
  cases: CaseBlueprint[];
  noGoTraps: NoGoTrap[];
}

export interface N8nExportPayload {
  workflowName: string;
  caseId: CaseId;
  selfHostedWarning: string;
  n8nJson: Record<string, unknown>;
}

export interface BridgeInboxStatus {
  watchFolderPath: string;
  watching: boolean;
  ignoredExtensions: string[];
  recentFiles: Array<{
    name: string;
    sizeBytes: number;
    modifiedAt: string;
    matchedShotCode?: string | null;
  }>;
}

export interface DistributionJobView extends DistributionJob {
  episodeTitle?: string;
  videoUrl?: string | null;
  burnedVideoUrl?: string | null;
  srtUrl?: string | null;
  assUrl?: string | null;
  usesFlowUiRender?: boolean;
}

export interface DistributionOverviewResponse {
  jobs: DistributionJobView[];
  ledger?: {
    totalEstimatedUsd: number;
    totalFlowCredits: number;
    cleanApiVideoCount: number;
    flowWatermarkRiskCount: number;
    entries: Array<{
      runId: string;
      caseId: CaseId;
      executionMode: string;
      costUsd: number;
      flowCredits: number;
      vnWatermarkSafe: boolean;
      createdAt: string;
    }>;
  };
}

export const api = {
  // ---------------- Health & Settings ----------------
  getHealth: () => requestJson<HealthResponse>('/api/health'),

  getSettings: () => requestJson<MaskedSettingsResponse>('/api/settings'),

  updateSettings: (payload: UpdateSettingsRequest) =>
    requestJson<MaskedSettingsResponse>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  resetAndReseed: () =>
    requestJson<{ ok: boolean; message?: string; counts?: Record<string, number> }>(
      '/api/settings/reset-seed',
      { method: 'POST' },
    ),

  clearDemoData: () =>
    requestJson<ClearDemoResponse>('/api/settings/clear-demo', {
      method: 'POST',
    }),

  revealExtensionToken: () =>
    requestJson<ExtensionTokenRevealResponse>('/api/settings/extension-token/reveal', {
      method: 'POST',
    }),

  rotateExtensionToken: () =>
    requestJson<ExtensionTokenRevealResponse>('/api/settings/extension-token/rotate', {
      method: 'POST',
    }),

  unpairExtension: () =>
    requestJson<{
      ok?: boolean;
      unpaired?: boolean;
      pairedExtensionId?: string | null;
      extensionPairingTokenMasked?: string | null;
    }>('/api/settings/extension-token/unpair', {
      method: 'POST',
    }),

  // ---------------- Cases & Economics ----------------
  getCases: async (): Promise<CasesCatalogResponse> => {
    const raw = await requestJson<unknown>('/api/cases');
    if (Array.isArray(raw)) {
      return { cases: raw as CaseBlueprint[], noGoTraps: [] };
    }
    const obj = raw as Record<string, unknown>;
    return {
      cases: unwrapArray<CaseBlueprint>(obj, ['cases', 'blueprints', 'items']),
      noGoTraps: unwrapArray<NoGoTrap>(obj, ['noGoTraps', 'traps']),
    };
  },

  recommendCase: async (quiz: CaseAdvisorQuiz): Promise<CaseRecommendationResult> => {
    const res = await requestJson<unknown>('/api/cases/recommend', {
      method: 'POST',
      body: JSON.stringify(quiz),
    });
    return unwrapObject<CaseRecommendationResult>(res, ['recommendation']);
  },

  simulateEconomics: async (req: EconomicsRequest): Promise<SeriesEconomicsResult> => {
    const res = await requestJson<unknown>('/api/cases/economics', {
      method: 'POST',
      body: JSON.stringify(req),
    });
    return unwrapObject<SeriesEconomicsResult>(res, ['economics']);
  },

  instantiateCase: async (
    caseId: CaseId,
    payload: Omit<InstantiateCaseRequest, 'caseId'>,
  ): Promise<WorkflowRecord> => {
    const res = await requestJson<unknown>(`/api/cases/${caseId}/instantiate`, {
      method: 'POST',
      body: JSON.stringify({ ...payload, caseId }),
    });
    return unwrapObject<WorkflowRecord>(res, ['workflow', 'data']);
  },

  // ---------------- AI Copilots ----------------
  validateAndRepairPrompt: (payload: PromptValidateRepairRequest) =>
    requestJson<PromptValidateRepairResponse>('/api/ai/prompt/validate-and-repair', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  auditCompliance: (payload: ComplianceAuditRequest) =>
    requestJson<ComplianceAuditResult>('/api/ai/compliance/audit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  diagnoseHook: async (payload: HookDiagnoseRequest): Promise<HookDiagnosis> => {
    const res = await requestJson<unknown>('/api/ai/hooks/diagnose', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return unwrapObject<HookDiagnosis>(res, ['diagnosis', 'result']);
  },

  applyHook: async (payload: HookApplyRequest): Promise<Episode> => {
    const res = await requestJson<unknown>('/api/ai/hooks/apply', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return unwrapObject<Episode>(res, ['episode']);
  },

  extractReferenceDna: (payload: ExtractReferenceDnaRequest) =>
    requestJson<ReferenceShotDnaResponse>('/api/ai/reference/extract-dna', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  uploadReferenceVideoForDna: (file: File, sceneThreshold = 0.35) => {
    const form = new FormData();
    form.append('file', file);
    form.append('sourceType', 'local_mp4');
    form.append('sceneThreshold', String(sceneThreshold));
    return requestJson<ReferenceShotDnaResponse>('/api/ai/reference/extract-dna', {
      method: 'POST',
      body: form,
    });
  },

  getAiLogs: async (): Promise<AiAssistLog[]> => {
    const res = await requestJson<unknown>('/api/ai/logs');
    return unwrapArray<AiAssistLog>(res, ['logs', 'items']);
  },

  // ---------------- AI Autopilot ("AI Làm Dùm") ----------------
  autopilotPlan: (payload: AutopilotPlanRequest) =>
    requestJson<AutopilotPlanResponse>('/api/ai/autopilot/plan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  autopilotSplitScript: (payload: LongFormScriptSplitRequest) =>
    requestJson<AutopilotPlanResponse>('/api/ai/autopilot/split-script', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  autopilotExternalPrompt: (payload: AutopilotExternalPromptRequest) =>
    requestJson<AutopilotExternalPromptResponse>('/api/ai/autopilot/external-prompt', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  autopilotParseImport: (payload: AutopilotParseImportRequest) =>
    requestJson<AutopilotPlanResponse>('/api/ai/autopilot/parse-import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  autopilotRewriteShot: (payload: AutopilotRewriteShotRequest) =>
    requestJson<AutopilotRewriteShotResponse>('/api/ai/autopilot/rewrite-shot', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  autopilotGenerateImage: (payload: AutopilotGenerateImageRequest) =>
    requestJson<AutopilotGenerateImageResponse>('/api/ai/autopilot/generate-image', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  autopilotCommit: (payload: AutopilotCommitRequest) =>
    requestJson<AutopilotCommitResponse>('/api/ai/autopilot/commit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // ---------------- Channels, Series & Episodes ----------------
  getChannelsTree: async (): Promise<ChannelTreeNode[]> => {
    const res = await requestJson<unknown>('/api/channels');
    return unwrapArray<ChannelTreeNode>(res, ['channels', 'items']);
  },

  createChannel: async (payload: CreateChannelRequest): Promise<Channel> => {
    const res = await requestJson<unknown>('/api/channels', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return unwrapObject<Channel>(res, ['channel']);
  },

  updateChannel: async (channelId: string, patch: UpdateChannelRequest): Promise<Channel> => {
    const res = await requestJson<unknown>(`/api/channels/${encodeURIComponent(channelId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return unwrapObject<Channel>(res, ['channel']);
  },

  deleteChannel: (channelId: string) =>
    requestJson<{ ok?: boolean; deleted?: boolean; id?: string }>(
      `/api/channels/${encodeURIComponent(channelId)}`,
      { method: 'DELETE' },
    ),

  createSeries: async (payload: CreateSeriesRequest): Promise<Series> => {
    const res = await requestJson<unknown>('/api/series', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return unwrapObject<Series>(res, ['series']);
  },

  updateSeries: async (seriesId: string, patch: UpdateSeriesRequest): Promise<Series> => {
    const res = await requestJson<unknown>(`/api/series/${encodeURIComponent(seriesId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return unwrapObject<Series>(res, ['series']);
  },

  deleteSeries: (seriesId: string) =>
    requestJson<{ ok?: boolean; deleted?: boolean; id?: string }>(
      `/api/series/${encodeURIComponent(seriesId)}`,
      { method: 'DELETE' },
    ),

  createEpisode: async (payload: CreateEpisodeRequest): Promise<Episode> => {
    const res = await requestJson<unknown>('/api/episodes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return unwrapObject<Episode>(res, ['episode']);
  },

  updateEpisode: async (
    episodeId: string,
    patch: UpdateEpisodeRequest & Partial<Pick<Episode, 'status'>>,
  ): Promise<Episode> => {
    const res = await requestJson<unknown>(`/api/episodes/${encodeURIComponent(episodeId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return unwrapObject<Episode>(res, ['episode']);
  },

  deleteEpisode: (episodeId: string) =>
    requestJson<{ ok?: boolean; deleted?: boolean; id?: string }>(
      `/api/episodes/${encodeURIComponent(episodeId)}`,
      { method: 'DELETE' },
    ),

  getSeriesNextEpisodeContext: (seriesId: string) =>
    requestJson<NextEpisodeContextResponse>(
      `/api/series/${encodeURIComponent(seriesId)}/next-episode-context`,
    ),

  // ---------------- Episode NLE Audio (TTS / Upload / BGM) & Finishing ----------------
  generateEpisodeVoiceover: (episodeId: string, payload: GenerateVoiceoverRequest) =>
    requestJson<GenerateVoiceoverResponse>(
      `/api/episodes/${encodeURIComponent(episodeId)}/voiceover/generate`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  generateEpisodeFreeVoiceover: (
    episodeId: string,
    payload: Partial<GenerateFreeVietnameseVoRequest> = {},
  ) =>
    requestJson<GenerateFreeVietnameseVoResponse>(
      `/api/episodes/${encodeURIComponent(episodeId)}/voiceover/generate-free`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  uploadEpisodeAudio: (episodeId: string, kind: 'voiceover' | 'bgm', file: File) => {
    const form = new FormData();
    form.append('kind', kind);
    form.append('file', file);
    return requestJson<UploadEpisodeAudioResponse>(
      `/api/episodes/${encodeURIComponent(episodeId)}/audio/upload`,
      {
        method: 'POST',
        body: form,
      },
    );
  },

  generateEpisodeBgm: (episodeId: string, payload: GenerateBgmRequest) =>
    requestJson<GenerateBgmResponse>(
      `/api/episodes/${encodeURIComponent(episodeId)}/bgm/generate`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  renderEpisodeFinishing: (episodeId: string, payload: RenderFinishingRequest) =>
    requestJson<RenderFinishingResponse>(
      `/api/episodes/${encodeURIComponent(episodeId)}/finishing/render`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  getEpisodeShots: async (episodeId: string): Promise<Shot[]> => {
    const res = await requestJson<unknown>(`/api/episodes/${encodeURIComponent(episodeId)}/shots`);
    return unwrapArray<Shot>(res, ['shots', 'items']);
  },

  createEpisodeShot: async (
    episodeId: string,
    payload: CreateEpisodeShotRequest,
  ): Promise<Shot> => {
    const res = await requestJson<unknown>(`/api/episodes/${encodeURIComponent(episodeId)}/shots`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return unwrapObject<Shot>(res, ['shot']);
  },

  getEpisodeStateDiff: (episodeId: string) =>
    requestJson<EpisodeStateDiffResponse>(`/api/episodes/${encodeURIComponent(episodeId)}/state-diff`),

  // ---------------- Visual Bible & Contact Sheet Slicer ----------------
  getBibles: async (): Promise<BibleWithAssets[]> => {
    const res = await requestJson<unknown>('/api/bibles');
    return unwrapArray<BibleWithAssets>(res, ['bibles', 'items']);
  },

  createVisualBible: async (payload: CreateVisualBibleRequest): Promise<VisualBible> => {
    const res = await requestJson<unknown>('/api/bibles', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return unwrapObject<VisualBible>(res, ['bible']);
  },

  deleteVisualBible: (bibleId: string) =>
    requestJson<{ ok?: boolean; deleted?: boolean; id?: string }>(
      `/api/bibles/${encodeURIComponent(bibleId)}`,
      { method: 'DELETE' },
    ),

  updateBible: async (
    bibleId: string,
    patch: UpdateVisualBibleRequest,
  ): Promise<VisualBible> => {
    const res = await requestJson<unknown>(`/api/bibles/${encodeURIComponent(bibleId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return unwrapObject<VisualBible>(res, ['bible']);
  },

  createBibleAsset: async (bibleId: string, payload: CreateBibleAssetRequest): Promise<BibleAsset> => {
    const res = await requestJson<unknown>(`/api/bibles/${encodeURIComponent(bibleId)}/assets`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return unwrapObject<BibleAsset>(res, ['asset']);
  },

  updateBibleAsset: async (
    assetId: string,
    patch: UpdateBibleAssetRequest,
  ): Promise<BibleAsset> => {
    const res = await requestJson<unknown>(`/api/bibles/assets/${encodeURIComponent(assetId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return unwrapObject<BibleAsset>(res, ['asset']);
  },

  uploadBibleAssetImage: async (assetId: string, file: File): Promise<BibleAsset> => {
    const form = new FormData();
    form.append('file', file);
    const res = await requestJson<unknown>(`/api/bible/assets/${assetId}/upload`, {
      method: 'POST',
      body: form,
    });
    return unwrapObject<BibleAsset>(res, ['asset']);
  },

  generateDemoGrid: (assetId: string, gridLayout: '2x2' | '3x3' = '2x2') =>
    requestJson<SliceGridResponse>(`/api/bible/assets/${assetId}/demo-grid`, {
      method: 'POST',
      body: JSON.stringify({ gridLayout }),
    }),

  sliceGrid: (assetId: string, payload: SliceGridRequest) =>
    requestJson<SliceGridResponse>(`/api/bible/assets/${assetId}/slice-grid`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteBibleAsset: (assetId: string) =>
    requestJson<{ ok: boolean }>(`/api/bible/assets/${assetId}`, { method: 'DELETE' }),

  // ---------------- Workflows & DAG Runs ----------------
  getWorkflows: async (): Promise<WorkflowRecord[]> => {
    const res = await requestJson<unknown>('/api/workflows');
    return unwrapArray<WorkflowRecord>(res, ['workflows', 'items']);
  },

  getWorkflow: async (workflowId: string): Promise<WorkflowRecord> => {
    const res = await requestJson<unknown>(`/api/workflows/${workflowId}`);
    return unwrapObject<WorkflowRecord>(res, ['workflow']);
  },

  saveWorkflow: async (payload: SaveWorkflowRequest, workflowId?: string): Promise<WorkflowRecord> => {
    const url = workflowId ? `/api/workflows/${workflowId}` : '/api/workflows';
    const res = await requestJson<unknown>(url, {
      method: workflowId ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
    return unwrapObject<WorkflowRecord>(res, ['workflow']);
  },

  deleteWorkflow: (workflowId: string) =>
    requestJson<{ ok: boolean }>(`/api/workflows/${workflowId}`, { method: 'DELETE' }),

  exportWorkflowN8n: async (workflowId: string): Promise<N8nExportPayload> => {
    const raw = await requestJson<Record<string, unknown>>(`/api/workflows/${workflowId}/export-n8n`);
    if (raw.n8nJson && typeof raw.n8nJson === 'object') {
      return raw as unknown as N8nExportPayload;
    }
    return {
      workflowName: String(raw.name ?? 'flowforge-workflow'),
      caseId: (raw.caseId as CaseId) ?? 'C1',
      selfHostedWarning:
        'Node Execute Command (FFmpeg local) chỉ chạy trên n8n Self-Hosted (Docker/Node), KHÔNG chạy trên n8n Cloud.',
      n8nJson: raw,
    };
  },

  downloadWorkflowN8nJson: (workflowId: string, caseId: CaseId) =>
    downloadBlob(`/api/workflows/${workflowId}/export-n8n?download=1`, `n8n-workflow-${caseId.toLowerCase()}.json`),

  getRuns: async (workflowId?: string): Promise<WorkflowRun[]> => {
    const qs = workflowId ? `?workflowId=${encodeURIComponent(workflowId)}` : '';
    const res = await requestJson<unknown>(`/api/runs${qs}`);
    return unwrapArray<WorkflowRun>(res, ['runs', 'items']);
  },

  startRun: async (payload: StartRunRequest): Promise<RunDetailResponse> => {
    const res = await requestJson<unknown>('/api/runs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return res as RunDetailResponse;
  },

  startBatchRun: async (payload: StartBatchRunRequest): Promise<{ batchRun: BatchRun; runs: WorkflowRun[] }> =>
    requestJson<{ batchRun: BatchRun; runs: WorkflowRun[] }>('/api/runs/batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getRunDetail: (runId: string) => requestJson<RunDetailResponse>(`/api/runs/${runId}`),

  resumeRun: (runId: string, payload: ResumeRunRequest) =>
    requestJson<RunDetailResponse>(`/api/runs/${runId}/resume`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  retryRunFromNode: (runId: string, nodeId: string) =>
    requestJson<RunDetailResponse>(`/api/runs/${runId}/retry-from/${encodeURIComponent(nodeId)}`, {
      method: 'POST',
    }),

  // ---------------- Flow Companion Bridge & QA ----------------
  getBridgeQueue: async (): Promise<BridgeQueueItem[]> => {
    const res = await requestJson<unknown>('/api/bridge/queue');
    return unwrapArray<BridgeQueueItem>(res, ['queue', 'items']);
  },

  getBridgeInbox: async (): Promise<BridgeInboxStatus> => {
    const raw = (await requestJson<Record<string, unknown>>('/api/bridge/inbox')) ?? {};
    const fileList = Array.isArray(raw.recentFiles)
      ? raw.recentFiles
      : Array.isArray(raw.readyFiles)
        ? raw.readyFiles
        : [];
    const recentFiles = fileList.map((entry) => {
      const item = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
      return {
        name: String(item.name ?? item.filename ?? 'unknown'),
        sizeBytes: Number(item.sizeBytes ?? 0),
        modifiedAt: String(item.modifiedAt ?? new Date().toISOString()),
        matchedShotCode:
          typeof item.matchedShotCode === 'string' ? item.matchedShotCode : null,
      };
    });
    return {
      watchFolderPath: String(raw.watchFolderPath ?? 'data/flow-inbox'),
      watching: typeof raw.watching === 'boolean' ? raw.watching : true,
      ignoredExtensions: Array.isArray(raw.ignoredExtensions)
        ? raw.ignoredExtensions.map(String)
        : ['.crdownload', '.part', '.tmp'],
      recentFiles,
    };
  },

  downloadFlowProductionPack: (runId: string) =>
    downloadBlob(`/api/bridge/runs/${runId}/flow-pack`, `FlowProductionPack-${runId.slice(0, 8)}.zip`),

  generateSampleTake: (runId: string, shotId?: string) =>
    requestJson<{ take: RenderTake; lastFrameUrl?: string; message?: string }>(
      `/api/bridge/runs/${runId}/generate-sample-take`,
      {
        method: 'POST',
        body: JSON.stringify({ shotId }),
      },
    ),

  uploadBridgeTake: (runId: string, file: File, shotId?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (shotId) form.append('shotId', shotId);
    return requestJson<{ take: RenderTake; lastFrameUrl?: string }>(
      `/api/bridge/runs/${runId}/upload-take`,
      {
        method: 'POST',
        body: form,
      },
    );
  },

  auditTake: async (
    takeId: string,
    payload: AuditTakeRequest,
  ): Promise<{ take?: RenderTake; audit: ContinuityAuditRubric }> => {
    const raw = (await requestJson<Record<string, unknown>>(
      `/api/bridge/takes/${takeId}/audit`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    )) as Record<string, unknown>;
    if (raw.audit && typeof raw.audit === 'object') {
      return {
        take: raw.take as RenderTake | undefined,
        audit: raw.audit as ContinuityAuditRubric,
      };
    }
    return {
      take: raw.take as RenderTake | undefined,
      audit: raw as unknown as ContinuityAuditRubric,
    };
  },

  auditRenderTake: (
    takeId: string,
    payload: AuditTakeRequest = { useLiveVisionIfAvailable: true },
  ) => api.auditTake(takeId, payload),

  trimTake: (takeId: string, payload: TrimTakeRequest) =>
    requestJson<TrimTakeResponse>(`/api/bridge/takes/${encodeURIComponent(takeId)}/trim`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  selectTake: (takeId: string) =>
    requestJson<SelectTakeResponse>(`/api/bridge/takes/${encodeURIComponent(takeId)}/select`, {
      method: 'POST',
    }),

  applyTakeRetake: (takeId: string, payload: ApplyRetakeRequest) =>
    requestJson<ApplyRetakeResponse>(
      `/api/bridge/takes/${encodeURIComponent(takeId)}/apply-retake`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  approveTake: (takeId: string, notes?: string) =>
    requestJson<{ take: RenderTake; ok: boolean }>(`/api/bridge/takes/${takeId}/approve`, {
      method: 'POST',
      body: JSON.stringify({ notes: notes ?? '' }),
    }),

  rerollTake: (takeId: string, reason?: string) =>
    requestJson<{ take: RenderTake; ok: boolean }>(`/api/bridge/takes/${takeId}/reroll`, {
      method: 'POST',
      body: JSON.stringify({ reason: reason ?? '' }),
    }),

  getExtensionStatus: () => requestJson<ExtensionStatusResponse>('/api/bridge/extension/status'),

  undoTakeIngest: (takeId: string) =>
    requestJson<UndoIngestResponse>(`/api/bridge/takes/${takeId}/undo-ingest`, {
      method: 'POST',
    }),

  reassignTake: (takeId: string, payload: ReassignTakeRequest) =>
    requestJson<ReassignTakeResponse>(`/api/bridge/takes/${takeId}/reassign`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateShot: async (shotId: string, patch: UpdateShotRequest): Promise<Shot> => {
    const res = await requestJson<unknown>(`/api/bridge/shots/${encodeURIComponent(shotId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return unwrapObject<Shot>(res, ['shot']);
  },

  deleteShot: (shotId: string) =>
    requestJson<{ ok?: boolean; deleted?: boolean; id?: string }>(
      `/api/bridge/shots/${encodeURIComponent(shotId)}`,
      { method: 'DELETE' },
    ),

  importTakeoutZip: (
    file: File,
    opts?: { seriesId?: string; episodeId?: string; createNewEpisodeTitle?: string },
  ) => {
    const form = new FormData();
    form.append('file', file);
    if (opts?.seriesId) form.append('seriesId', opts.seriesId);
    if (opts?.episodeId) form.append('episodeId', opts.episodeId);
    if (opts?.createNewEpisodeTitle?.trim()) {
      form.append('createNewEpisodeTitle', opts.createNewEpisodeTitle.trim());
    }
    return requestJson<FlowImportResponse>('/api/bridge/import/takeout-zip', {
      method: 'POST',
      body: form,
    });
  },

  importUploadedClips: (
    files: File[],
    opts?: { seriesId?: string; episodeId?: string; createNewEpisodeTitle?: string },
  ) => {
    const form = new FormData();
    for (const file of files) {
      form.append('files', file, file.webkitRelativePath || file.name);
    }
    if (opts?.seriesId) form.append('seriesId', opts.seriesId);
    if (opts?.episodeId) form.append('episodeId', opts.episodeId);
    if (opts?.createNewEpisodeTitle?.trim()) {
      form.append('createNewEpisodeTitle', opts.createNewEpisodeTitle.trim());
    }
    return requestJson<FlowImportResponse>('/api/bridge/import/upload-clips', {
      method: 'POST',
      body: form,
    });
  },

  importLocalFolder: (payload: FlowFolderImportRequest) =>
    requestJson<FlowImportResponse>('/api/bridge/import/folder', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // ---------------- Distribution & Post-Mortem ----------------
  getDistributionOverview: async (): Promise<DistributionOverviewResponse> => {
    const [res, runsList] = await Promise.all([
      requestJson<unknown>('/api/distribution'),
      requestJson<unknown>('/api/runs')
        .then((r) => unwrapArray<WorkflowRun>(r, ['runs', 'items']))
        .catch(() => [] as WorkflowRun[]),
    ]);

    if (Array.isArray(res)) {
      return { jobs: res as DistributionJobView[] };
    }
    const obj = res as Record<string, unknown>;
    const jobs = unwrapArray<DistributionJobView>(obj, ['jobs', 'items']);
    const rawLedger = (obj.ledger ?? obj.costLedger) as Record<string, unknown> | undefined;
    if (!rawLedger || typeof rawLedger !== 'object') {
      return { jobs };
    }
    if (Array.isArray(rawLedger.entries) && rawLedger.entries.length > 0) {
      return {
        jobs,
        ledger: rawLedger as DistributionOverviewResponse['ledger'],
      };
    }

    const byCase = Array.isArray(rawLedger.byCase)
      ? (rawLedger.byCase as Array<Record<string, unknown>>)
      : [];
    const riskCount = Number(rawLedger.vnWatermarkRiskTakes ?? rawLedger.flowWatermarkRiskCount ?? 0);

    // Aggregate accurately per-run whenever /api/runs returned real runs; otherwise fall back cleanly to byCase.
    const sortedRuns = [...runsList].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );

    const runSumUsd =
      Math.round(sortedRuns.reduce((sum, r) => sum + Number(r.totalEstimatedCostUsd ?? 0), 0) * 1000) /
      1000;
    const runSumCredits = Math.round(
      sortedRuns.reduce((sum, r) => sum + Number(r.totalFlowCredits ?? 0), 0),
    );
    const byCaseSumUsd =
      Math.round(byCase.reduce((sum, row) => sum + Number(row.totalUsd ?? 0), 0) * 1000) / 1000;
    const byCaseSumCredits = Math.round(
      byCase.reduce((sum, row) => sum + Number(row.totalFlowCredits ?? 0), 0),
    );

    const totalEstimatedUsd = Math.max(
      Number(rawLedger.totalEstimatedCostUsd ?? rawLedger.totalEstimatedUsd ?? 0),
      runSumUsd,
      byCaseSumUsd,
    );
    const totalFlowCredits = Math.max(
      Number(rawLedger.totalFlowCredits ?? 0),
      runSumCredits,
      byCaseSumCredits,
    );

    const perRunEntries =
      sortedRuns.length > 0
        ? sortedRuns.slice(0, 20).map((run) => {
            const credits = Math.round(Number(run.totalFlowCredits ?? 0));
            const costUsd = Math.round(Number(run.totalEstimatedCostUsd ?? 0) * 1000) / 1000;
            const usesFlowBridge =
              run.executionMode === 'hybrid_flow_bridge' || credits > 0;
            return {
              runId: run.id,
              caseId: run.caseId,
              executionMode: `${run.executionMode} · ${run.status}`,
              costUsd,
              flowCredits: credits,
              vnWatermarkSafe: !usesFlowBridge,
              createdAt: run.createdAt,
            };
          })
        : byCase.map((row) => ({
            runId: `${String(row.caseId ?? 'CASE')} · ${Number(row.runCount ?? 1)} runs`,
            caseId: (row.caseId as CaseId) ?? 'C1',
            executionMode: `${Number(row.runCount ?? 1)} phiên thực thi`,
            costUsd: Math.round(Number(row.totalUsd ?? 0) * 1000) / 1000,
            flowCredits: Math.round(Number(row.totalFlowCredits ?? 0)),
            vnWatermarkSafe: Number(row.totalFlowCredits ?? 0) === 0,
            createdAt: '',
          }));

    const cleanApiRunsCount =
      typeof rawLedger.cleanApiVideoCount === 'number'
        ? rawLedger.cleanApiVideoCount
        : sortedRuns.filter(
            (r) => r.executionMode === 'live_api' && Number(r.totalFlowCredits ?? 0) === 0,
          ).length;

    return {
      jobs,
      ledger: {
        totalEstimatedUsd,
        totalFlowCredits,
        cleanApiVideoCount: cleanApiRunsCount,
        flowWatermarkRiskCount: riskCount,
        entries: perRunEntries,
      },
    };
  },

  createDistributionJob: async (payload: CreateDistributionJobRequest): Promise<DistributionJob> => {
    const res = await requestJson<unknown>('/api/distribution', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return unwrapObject<DistributionJob>(res, ['job']);
  },

  publishDistributionJob: async (jobId: string): Promise<DistributionJob> => {
    const res = await requestJson<unknown>(`/api/distribution/${jobId}/publish`, {
      method: 'POST',
    });
    return unwrapObject<DistributionJob>(res, ['job']);
  },

  downloadPublishKit: (jobId: string) =>
    downloadBlob(`/api/distribution/${jobId}/publish-kit`, `PublishKit-${jobId.slice(0, 8)}.zip`),

  submitPostMortem: (jobId: string, payload: PostMortemRequest) =>
    requestJson<PostMortemResponse>(`/api/distribution/${jobId}/post-mortem`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteDistributionJob: (jobId: string) =>
    requestJson<{ ok?: boolean; deleted?: boolean; id?: string }>(
      `/api/distribution/${encodeURIComponent(jobId)}`,
      { method: 'DELETE' },
    ),

  // ---- Antigravity Neon XHigh Fallback Bridge ($0 Flow Credit Mode) ----
  getAntigravityPromptPack: (
    episodeId: string,
    opts?: { mode?: AntigravityProductionMode; targetModel?: string },
  ) => {
    const qs = new URLSearchParams();
    if (opts?.mode) qs.set('mode', opts.mode);
    if (opts?.targetModel) qs.set('model', opts.targetModel);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<AntigravityPromptPackResponse>(
      `/api/bridge/episodes/${encodeURIComponent(episodeId)}/antigravity-pack${suffix}`,
    );
  },

  ingestAntigravityShots: (episodeId: string, payload: Partial<AntigravityIngestRequest>) =>
    requestJson<AntigravityIngestResponse>(
      `/api/bridge/episodes/${encodeURIComponent(episodeId)}/antigravity-ingest`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  animateAntigravityScenes: (episodeId: string, payload: AntigravityAnimateScenesRequest) =>
    requestJson<AntigravityIngestResponse>(
      `/api/bridge/episodes/${encodeURIComponent(episodeId)}/antigravity-animate-scenes`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
};
