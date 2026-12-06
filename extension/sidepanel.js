// FlowForge Companion — Side Panel Controller (T1-4 & P1-2)
// Owns persistent SSE (fetch + ReadableStream with X-FlowForge-Ext-Token header),
// 12s heartbeat, 5s polling fallback, composite runId::nodeId keying, Visual Continuity Chain
// (Start Frame / Clean Last Frame + Visual Bible Ingredients Copy/Save PNG + promptToken),
// Veo(3)/Omni(6) ref-cap guard, Lock Shot (Multi-Take A/B), inline Takes Strip + Auto-Trim Warp
// + Vision QA Verdict / 1-click Retake Fix, and manual download catch.

const DEFAULT_SERVER_URL = 'http://127.0.0.1:3001';
const HEARTBEAT_INTERVAL_MS = 12_000;
const POLL_FALLBACK_INTERVAL_MS = 5_000;
const SSE_INITIAL_BACKOFF_MS = 2_000;
const SSE_MAX_BACKOFF_MS = 15_000;
const MAX_BLOB_CACHE_SIZE = 48;

const STORAGE_KEYS = {
  SERVER_URL: 'serverUrl',
  EXT_TOKEN: 'extToken',
};

const FLOW_MODE_META = {
  ingredients_to_video: { label: 'Ingredients to Video', badgeClass: 'badge badge-orange', kind: 'ingredients' },
  flow_ingredients: { label: 'Ingredients to Video', badgeClass: 'badge badge-orange', kind: 'ingredients' },
  first_last_frame: { label: 'Frames to Video', badgeClass: 'badge badge-blue', kind: 'frames' },
  flow_frames_matchcut: { label: 'Frames to Video', badgeClass: 'badge badge-blue', kind: 'frames' },
  extend_video: { label: 'Extend', badgeClass: 'badge badge-violet', kind: 'extend' },
  flow_extend_jumpto: { label: 'Extend', badgeClass: 'badge badge-violet', kind: 'extend' },
  text_to_video: { label: 'Text to Video', badgeClass: 'badge badge-neutral', kind: 't2v' },
  flow_t2v: { label: 'Text to Video', badgeClass: 'badge badge-neutral', kind: 't2v' },
  flow_jump_to: { label: 'Jump To', badgeClass: 'badge badge-violet', kind: 'extend' },
  flow_insert_remove: { label: 'Insert / Remove', badgeClass: 'badge badge-orange', kind: 'ingredients' },
  flow_scenebuilder: { label: 'Scenebuilder', badgeClass: 'badge badge-blue', kind: 'frames' },
  flow_camera_controls: { label: 'Camera Controls', badgeClass: 'badge badge-blue', kind: 'frames' },
  flow_relighting: { label: 'Relighting', badgeClass: 'badge badge-orange', kind: 'ingredients' },
  standalone_upscale: { label: 'Upscale', badgeClass: 'badge badge-neutral', kind: 't2v' },
  center_safe_crop: { label: 'Center-Safe Crop', badgeClass: 'badge badge-neutral', kind: 't2v' },
  flow_pack_wait_inbox: { label: 'Flow Bridge', badgeClass: 'badge badge-orange', kind: 'ingredients' },
  proxy_draft_handoff: { label: 'Proxy Draft', badgeClass: 'badge badge-neutral', kind: 't2v' },
};

const CAMERA_LABELS = {
  static: 'Cố định (Static)',
  pan_left: 'Pan trái',
  pan_right: 'Pan phải',
  tilt_up: 'Tilt lên',
  tilt_down: 'Tilt xuống',
  dolly_in: 'Dolly In',
  dolly_out: 'Dolly Out',
  orbit_slow: 'Orbit chậm',
  orbit_360_rapid: 'Orbit 360° nhanh',
  handheld_micro: 'Handheld nhẹ',
  zoom_in: 'Zoom In',
  zoom_out: 'Zoom Out',
};

const SHOT_STATUS_LABELS = {
  pending: 'Chờ tạo',
  generating: 'Đang tạo',
  awaiting_flow_bridge: 'Chờ Google Flow',
  qa_review: 'Chờ duyệt QA',
  approved: 'Đã duyệt',
  rejected: 'Cần quay lại',
};

const ASSET_TYPE_LABELS = {
  character: 'Nhân vật',
  location: 'Bối cảnh',
  prop: 'Đạo cụ',
  style_plate: 'Phong cách',
  product_plate: 'Sản phẩm',
  contact_sheet: 'Bảng gốc',
  sliced_tile: 'Ô cắt',
};

// ---------------------------------------------------------------------------
// Application State
// ---------------------------------------------------------------------------

const state = {
  serverUrl: DEFAULT_SERVER_URL,
  extToken: '',
  paired: false,
  showingSettings: false,
  connectionStatus: 'idle', // 'idle' | 'connected' | 'reconnecting' | 'offline'
  sseConnected: false,
  sseAbortController: null,
  sseBackoffMs: SSE_INITIAL_BACKOFF_MS,
  sseRetryTimer: null,
  heartbeatTimer: null,
  pollTimer: null,
  countdownTimer: null,
  tabPollTimer: null,
  toastTimer: null,

  queue: [],
  selectedRunKey: null, // Composite `${runId}::${nodeId}`
  selectedShotId: null,
  selectedTakeByShot: new Map(), // shotId -> takeId

  lockShot: false,
  armedState: {
    armed: false,
    runId: null,
    nodeId: null,
    shotId: null,
    shotCode: null,
    episodeTitle: null,
    lockShot: false,
    armedAt: null,
    armedExpiresAt: null,
  },
  lastCaughtTake: null,
  lastCatchError: null,

  activeTabUrl: '',
  flowTab: null,

  recentDrawerOpen: false,
  recentDownloads: [],

  // Cache artifact image blobs + object URLs: fullUrl -> { blob, objectUrl }
  imageCache: new Map(),
};

// ---------------------------------------------------------------------------
// DOM References
// ---------------------------------------------------------------------------

const dom = {
  connPill: document.getElementById('connPill'),
  connPillText: document.getElementById('connPillText'),
  refreshBtn: document.getElementById('refreshBtn'),
  settingsBtn: document.getElementById('settingsBtn'),

  flowTabDot: document.getElementById('flowTabDot'),
  flowTabStatus: document.getElementById('flowTabStatus'),
  openFlowBtn: document.getElementById('openFlowBtn'),

  toastBanner: document.getElementById('toastBanner'),

  pairingView: document.getElementById('pairingView'),
  pairedSummaryBox: document.getElementById('pairedSummaryBox'),
  pairedServerLabel: document.getElementById('pairedServerLabel'),
  backToWorkbenchBtn: document.getElementById('backToWorkbenchBtn'),
  disconnectBtn: document.getElementById('disconnectBtn'),
  pairingForm: document.getElementById('pairingForm'),
  serverUrlInput: document.getElementById('serverUrlInput'),
  serverUrlHint: document.getElementById('serverUrlHint'),
  extTokenInput: document.getElementById('extTokenInput'),
  toggleTokenVisBtn: document.getElementById('toggleTokenVisBtn'),
  pairingError: document.getElementById('pairingError'),
  connectBtn: document.getElementById('connectBtn'),
  openStudioSettingsBtn: document.getElementById('openStudioSettingsBtn'),

  workbenchView: document.getElementById('workbenchView'),

  catchErrorCard: document.getElementById('catchErrorCard'),
  catchErrorTitle: document.getElementById('catchErrorTitle'),
  catchErrorMsg: document.getElementById('catchErrorMsg'),
  catchErrorFile: document.getElementById('catchErrorFile'),
  dismissErrorBtn: document.getElementById('dismissErrorBtn'),
  openAllowlistSettingsBtn: document.getElementById('openAllowlistSettingsBtn'),
  openRecentFromErrorBtn: document.getElementById('openRecentFromErrorBtn'),

  caughtTakeCard: document.getElementById('caughtTakeCard'),
  caughtShotLabel: document.getElementById('caughtShotLabel'),
  caughtSourceBadge: document.getElementById('caughtSourceBadge'),
  dismissCaughtBtn: document.getElementById('dismissCaughtBtn'),
  caughtLastFrameImg: document.getElementById('caughtLastFrameImg'),
  caughtThumbFallback: document.getElementById('caughtThumbFallback'),
  caughtThumbBtns: document.getElementById('caughtThumbBtns'),
  copyCaughtFrameBtn: document.getElementById('copyCaughtFrameBtn'),
  saveCaughtFrameBtn: document.getElementById('saveCaughtFrameBtn'),
  caughtFileName: document.getElementById('caughtFileName'),
  caughtMetrics: document.getElementById('caughtMetrics'),
  caughtNextNotice: document.getElementById('caughtNextNotice'),
  approveCaughtBtn: document.getElementById('approveCaughtBtn'),
  resumeCaughtBtn: document.getElementById('resumeCaughtBtn'),
  toggleReassignBtn: document.getElementById('toggleReassignBtn'),
  undoCaughtBtn: document.getElementById('undoCaughtBtn'),
  reassignRow: document.getElementById('reassignRow'),
  reassignShotSelect: document.getElementById('reassignShotSelect'),
  confirmReassignBtn: document.getElementById('confirmReassignBtn'),

  emptyQueueCard: document.getElementById('emptyQueueCard'),
  openStudioBtn: document.getElementById('openStudioBtn'),
  retryQueueBtn: document.getElementById('retryQueueBtn'),

  activeQueueArea: document.getElementById('activeQueueArea'),
  syncModeBadge: document.getElementById('syncModeBadge'),
  runSelect: document.getElementById('runSelect'),
  resumeRunBtn: document.getElementById('resumeRunBtn'),
  runNodeSubline: document.getElementById('runNodeSubline'),
  shotPillsContainer: document.getElementById('shotPillsContainer'),

  shotCodeTitle: document.getElementById('shotCodeTitle'),
  flowModeBadge: document.getElementById('flowModeBadge'),
  shotStatusBadge: document.getElementById('shotStatusBadge'),
  shotMetaChips: document.getElementById('shotMetaChips'),
  flowRecipeBox: document.getElementById('flowRecipeBox'),
  refCapWarning: document.getElementById('refCapWarning'),

  armBox: document.getElementById('armBox'),
  armStatusTitle: document.getElementById('armStatusTitle'),
  armCountdown: document.getElementById('armCountdown'),
  armStatusDesc: document.getElementById('armStatusDesc'),
  toggleArmBtn: document.getElementById('toggleArmBtn'),
  lockShotRow: document.getElementById('lockShotRow'),
  lockShotToggle: document.getElementById('lockShotToggle'),
  lockShotHint: document.getElementById('lockShotHint'),
  lockShotBadge: document.getElementById('lockShotBadge'),

  promptCharCount: document.getElementById('promptCharCount'),
  copyPromptMiniBtn: document.getElementById('copyPromptMiniBtn'),
  promptTextBox: document.getElementById('promptTextBox'),
  negativePromptBox: document.getElementById('negativePromptBox'),
  fillPromptBtn: document.getElementById('fillPromptBtn'),

  startFrameSection: document.getElementById('startFrameSection'),
  startFrameSourceBadge: document.getElementById('startFrameSourceBadge'),
  startFrameContainer: document.getElementById('startFrameContainer'),

  assetsCountLabel: document.getElementById('assetsCountLabel'),
  assetsStrip: document.getElementById('assetsStrip'),

  shotTakesSection: document.getElementById('shotTakesSection'),
  shotTakesCount: document.getElementById('shotTakesCount'),
  takesStripBar: document.getElementById('takesStripBar'),
  activeTakeDetail: document.getElementById('activeTakeDetail'),

  toggleRecentDrawerBtn: document.getElementById('toggleRecentDrawerBtn'),
  recentDrawerChevron: document.getElementById('recentDrawerChevron'),
  recentDownloadsBody: document.getElementById('recentDownloadsBody'),
  clearAllIngestedBtn: document.getElementById('clearAllIngestedBtn'),
  refreshDownloadsBtn: document.getElementById('refreshDownloadsBtn'),
  recentDownloadsList: document.getElementById('recentDownloadsList'),
};

// ---------------------------------------------------------------------------
// Utility Helpers
// ---------------------------------------------------------------------------

function normalizeLoopbackUrl(raw) {
  const input = typeof raw === 'string' ? raw.trim() : '';
  if (!input) return { ok: true, url: DEFAULT_SERVER_URL };
  try {
    const u = new URL(input);
    if (u.protocol !== 'http:') {
      return { ok: false, error: 'Chỉ hỗ trợ giao thức http:// tới FlowForge cục bộ.' };
    }
    const host = u.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]') {
      return { ok: false, error: 'Địa chỉ máy chủ phải là loopback cục bộ (127.0.0.1 hoặc localhost).' };
    }
    return { ok: true, url: `${u.protocol}//${u.host}` };
  } catch {
    return { ok: false, error: 'Địa chỉ URL không hợp lệ (ví dụ: http://127.0.0.1:3001).' };
  }
}

function getQueueItemKey(item) {
  if (!item || !item.runId) return '';
  return `${item.runId}::${item.nodeId || 'default'}`;
}

function formatNodeLabel(item) {
  if (!item) return 'Flow Bridge';
  if (typeof item.nodeLabel === 'string' && item.nodeLabel.trim()) {
    return item.nodeLabel.trim();
  }
  const branch = String(item.branchRole || '').toLowerCase();
  const nid = String(item.nodeId || '').toLowerCase();
  if (branch === 'ugc_hooks' || nid.includes('hook')) return 'Hooks Bridge';
  if (branch === 'ugc_locked_body' || nid.includes('body')) return 'Body Bridge';
  if (nid === 'flow_bridge_handoff' || item.nodeType === 'flow_bridge_handoff') {
    return 'Flow Bridge';
  }
  return item.nodeId || item.nodeType || 'Bridge';
}

function formatRunOptionLabel(item) {
  const seriesOrWf =
    (typeof item.seriesTitle === 'string' && item.seriesTitle.trim()) ||
    item.workflowName ||
    item.caseId;
  const ep = typeof item.episodeTitle === 'string' && item.episodeTitle.trim() ? item.episodeTitle.trim() : '';
  const nodeLabel = formatNodeLabel(item);
  const shotsCount = Array.isArray(item.shots) ? item.shots.length : 0;
  const n8nTag = item.n8nWaiting ? ' [n8n Wait]' : '';
  const left = ep ? `${seriesOrWf} / ${ep}` : seriesOrWf;
  return `${item.caseId} · ${left} — ${nodeLabel} (${shotsCount} shots)${n8nTag}`;
}

function toEpochMs(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function formatCountdown(msRemaining) {
  const totalSec = Math.max(0, Math.floor(msRemaining / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatRelativeTime(isoOrMs) {
  const ts = toEpochMs(isoOrMs);
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s trước`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút trước`;
  return `${Math.floor(diffSec / 3600)} giờ trước`;
}

function sanitizeFileSlug(text, fallback = 'asset') {
  const normalized = String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return normalized || fallback;
}

function estimateFlowCredits(shot, run) {
  if (!shot) return 8;
  if (typeof shot.estimatedFlowCredits === 'number' && shot.estimatedFlowCredits > 0) {
    return Math.round(shot.estimatedFlowCredits);
  }
  const tier = String((run && run.flowQualityTier) || '').toLowerCase();
  const dur = Math.max(2, Number(shot.durationSec || 6));
  const res = String(shot.resolution || '720p').toLowerCase();

  if (tier.includes('360p')) return Math.max(4, Math.round(dur * 1));
  if (tier.includes('omni_1_2_720p')) return Math.max(8, Math.round(dur * 3));
  if (tier.includes('4k') || res === '4k') return 40;
  if (tier.includes('1080p') || res === '1080p') return 20;
  if (res === '360p') return Math.max(4, Math.round(dur * 1));
  return Math.max(5, Math.min(20, Math.round(dur * 1.5)));
}

function getCompiledPrompt(shot) {
  if (!shot) return '';
  const dna = shot.promptDna || {};
  if (typeof dna.compiledPrompt === 'string' && dna.compiledPrompt.trim()) {
    return dna.compiledPrompt.trim();
  }
  return [dna.subject, dna.action, dna.environment, dna.lighting, dna.styleToken]
    .filter((s) => typeof s === 'string' && s.trim().length > 0)
    .join('. ');
}

function getFlowModeMeta(shot, run) {
  const modeKey = (shot && shot.operationMode) || (run && run.flowMode) || 'ingredients_to_video';
  return (
    FLOW_MODE_META[modeKey] || {
      label: modeKey,
      badgeClass: 'badge badge-orange',
      kind: 'ingredients',
    }
  );
}

function getFlowModeDisplay(shot, run) {
  return getFlowModeMeta(shot, run).label;
}

function getModelRefCapInfo(shot, run) {
  const refCapVeo = Number((shot && shot.refCapVeo) || (run && run.refCapVeo)) || 3;
  const refCapOmni = Number((shot && shot.refCapOmni) || (run && run.refCapOmni)) || 6;
  const modelStr = `${String((shot && shot.modelId) || '')} ${String((run && run.flowQualityTier) || '')}`.toLowerCase();
  const isOmni = modelStr.includes('omni');
  const isVeo = modelStr.includes('veo');
  const uniqueRefIds = Array.isArray(shot && shot.referenceAssetIds)
    ? Array.from(new Set(shot.referenceAssetIds.filter(Boolean)))
    : [];
  const refCount = uniqueRefIds.length;
  const effectiveCap = isOmni ? refCapOmni : refCapVeo;
  const modelLabel = isOmni ? 'Omni' : isVeo ? 'Veo' : 'Flow UI (Veo)';

  let severity = 'ok'; // 'ok' | 'warn' | 'error'
  let warningText = '';

  if (isVeo && refCount > refCapVeo) {
    severity = 'error';
    warningText = `Quá giới hạn Veo (${refCount}/${refCapVeo} ảnh): Google Flow Veo chỉ hỗ trợ tối đa ${refCapVeo} ảnh tham chiếu. Hãy bỏ bớt ${refCount - refCapVeo} ảnh hoặc chuyển sang Omni (tối đa ${refCapOmni} ảnh).`;
  } else if (isOmni && refCount > refCapOmni) {
    severity = 'error';
    warningText = `Quá giới hạn Omni (${refCount}/${refCapOmni} ảnh): Omni chỉ hỗ trợ tối đa ${refCapOmni} ảnh tham chiếu. Hãy bỏ bớt ${refCount - refCapOmni} ảnh.`;
  } else if (!isVeo && !isOmni && refCount > refCapVeo) {
    severity = refCount > refCapOmni ? 'error' : 'warn';
    warningText =
      refCount > refCapOmni
        ? `Quá giới hạn ảnh tham chiếu (${refCount} ảnh): Veo tối đa ${refCapVeo} ảnh và Omni tối đa ${refCapOmni} ảnh.`
        : `Cảnh báo Ref Cap (${refCount} ảnh): Veo trên Google Flow chỉ nhận tối đa ${refCapVeo} ảnh — chỉ Omni 1.2 mới hỗ trợ tối đa ${refCapOmni} ảnh!`;
  }

  return {
    refCount,
    refCapVeo,
    refCapOmni,
    effectiveCap,
    isOmni,
    isVeo,
    modelLabel,
    severity,
    warningText,
  };
}

/**
 * Resolves any FlowForge artifact/media URL cleanly onto the paired loopback origin.
 * Never returns raw local filesystem paths (e.g. C:\... or relative disk paths).
 */
function resolveArtifactUrl(relOrAbsUrl) {
  if (typeof relOrAbsUrl !== 'string' || !relOrAbsUrl.trim()) return null;
  const trimmed = relOrAbsUrl.trim();
  if (trimmed.startsWith('/api/artifacts/') || trimmed.startsWith('/api/media/')) {
    return `${state.serverUrl}${trimmed}`;
  }
  if (trimmed.startsWith('api/artifacts/') || trimmed.startsWith('api/media/')) {
    return `${state.serverUrl}/${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
    if (
      parsed.protocol === 'http:' &&
      isLoopback &&
      (parsed.pathname.startsWith('/api/artifacts/') || parsed.pathname.startsWith('/api/media/'))
    ) {
      // Normalize onto the paired serverUrl origin so localhost <-> 127.0.0.1 stays consistent
      return `${state.serverUrl}${parsed.pathname}${parsed.search}`;
    }
  } catch {
    // Ignore non-URL local disk paths
  }
  return null;
}

function showToast(message, variant = 'default', durationMs = 3400) {
  if (state.toastTimer) {
    clearTimeout(state.toastTimer);
    state.toastTimer = null;
  }
  dom.toastBanner.textContent = message;
  dom.toastBanner.className = `toast ${variant !== 'default' ? `toast-${variant}` : ''}`;
  state.toastTimer = setTimeout(() => {
    dom.toastBanner.classList.add('hidden');
  }, durationMs);
}

function sendBgMessage(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(response || { ok: false, error: 'Empty response' });
      });
    } catch (err) {
      resolve({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
}

function buildHeartbeatArmedPayload() {
  const a = state.armedState || {};
  return {
    armed: Boolean(a.armed),
    runId: a.runId || null,
    nodeId: a.nodeId || null,
    shotId: a.shotId || null,
    shotCode: a.shotCode || null,
    armedAt: a.armedAt ? String(a.armedAt) : null,
    armedExpiresAt: a.armedExpiresAt ? String(a.armedExpiresAt) : null,
  };
}

// ---------------------------------------------------------------------------
// Authenticated API Client (Strict Header Auth — Zero Query-String Token)
// ---------------------------------------------------------------------------

async function apiRequest(path, options = {}, overrideAuth = null) {
  const baseUrl = (overrideAuth && overrideAuth.serverUrl) || state.serverUrl;
  const token = (overrideAuth && overrideAuth.extToken) || state.extToken;
  const headers = {
    'X-FlowForge-Ext-Token': token,
    ...(options.headers || {}),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

/**
 * Calls the extension-namespaced route first (strict chrome-extension:// CORS boundary),
 * and cleanly falls back to secondary route(s) if 404/403 (e.g. during staged backend rollouts).
 */
async function apiRequestWithFallbacks(paths, options = {}) {
  let lastRes = { ok: false, status: 0, data: null };
  for (let i = 0; i < paths.length; i += 1) {
    const res = await apiRequest(paths[i], options);
    lastRes = res;
    if (res.ok) return res;
    if (res.status !== 404 && res.status !== 403 && res.status !== 405) {
      return res;
    }
  }
  return lastRes;
}

async function sendHeartbeat(overrideAuth = null) {
  const manifest = chrome.runtime.getManifest();
  const payload = {
    extensionVersion: manifest.version || '1.1.0',
    activeTabUrl: state.activeTabUrl || null,
    armedState: buildHeartbeatArmedPayload(),
  };
  return apiRequest(
    '/api/bridge/extension/heartbeat',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    overrideAuth,
  );
}

async function fetchQueue() {
  if (!state.paired || !state.extToken) return;
  try {
    const res = await apiRequest('/api/bridge/extension/queue', { method: 'GET' });
    if (res.ok && res.data && Array.isArray(res.data.queue)) {
      applyQueueSnapshot(res.data.queue);
      if (state.connectionStatus !== 'connected') {
        setConnectionStatus('connected');
      }
    } else if (res.status === 401 || res.status === 403) {
      setConnectionStatus('offline');
      showToast('Token không hợp lệ hoặc Extension chưa khớp. Vui lòng ghép nối lại.', 'error', 4500);
    }
  } catch {
    if (!state.sseConnected) {
      setConnectionStatus('offline');
    }
  }
}

// ---------------------------------------------------------------------------
// Live Queue Sync: fetch() + ReadableStream SSE + Exponential Backoff + 5s Poll
// ---------------------------------------------------------------------------

function stopLiveSync() {
  if (state.sseAbortController) {
    state.sseAbortController.abort();
    state.sseAbortController = null;
  }
  if (state.sseRetryTimer) {
    clearTimeout(state.sseRetryTimer);
    state.sseRetryTimer = null;
  }
  if (state.heartbeatTimer) {
    clearInterval(state.heartbeatTimer);
    state.heartbeatTimer = null;
  }
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
  state.sseConnected = false;
  updateSyncModeBadge();
}

function startLiveSync() {
  stopLiveSync();
  if (!state.paired || !state.extToken) return;

  fetchQueue();
  sendHeartbeat().catch(() => {});
  connectSseStream();

  state.heartbeatTimer = setInterval(async () => {
    if (!state.paired) return;
    await refreshFlowTabStatus();
    try {
      const res = await sendHeartbeat();
      if (res.ok) {
        if (state.connectionStatus !== 'connected') setConnectionStatus('connected');
      } else if (res.status === 401 || res.status === 403) {
        setConnectionStatus('offline');
      }
    } catch {
      if (!state.sseConnected) setConnectionStatus('offline');
    }
  }, HEARTBEAT_INTERVAL_MS);

  state.pollTimer = setInterval(() => {
    if (!state.paired) return;
    if (!state.sseConnected) {
      fetchQueue();
    }
  }, POLL_FALLBACK_INTERVAL_MS);
}

function scheduleSseReconnect() {
  if (!state.paired || !state.extToken) return;
  if (state.sseRetryTimer) clearTimeout(state.sseRetryTimer);

  const waitMs = state.sseBackoffMs;
  state.sseBackoffMs = Math.min(SSE_MAX_BACKOFF_MS, state.sseBackoffMs * 2);

  state.sseRetryTimer = setTimeout(() => {
    state.sseRetryTimer = null;
    connectSseStream();
  }, waitMs);
}

const SSE_REFRESH_EVENTS = new Set([
  'queue_snapshot',
  'queue_updated',
  'queue',
  'take_ingested',
  'take_caught',
  'take_updated',
  'take_audited',
  'shot_retake_armed',
  'take_undone',
  'take_reassigned',
  'take_approved',
  'run_resumed',
]);

function handleSseEvent(eventName, rawData) {
  if (!rawData) return;
  let parsed = null;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return;
  }

  const snapshotQueue =
    (parsed && Array.isArray(parsed.queue) && parsed.queue) ||
    (parsed && parsed.payload && Array.isArray(parsed.payload.queue) && parsed.payload.queue) ||
    null;

  if (snapshotQueue) {
    applyQueueSnapshot(snapshotQueue);
    return;
  }

  const effectiveType =
    (parsed && typeof parsed.type === 'string' && parsed.type) || eventName;
  const payload = (parsed && parsed.payload && typeof parsed.payload === 'object' ? parsed.payload : parsed) || {};
  const eventShotId = (parsed && parsed.shotId) || payload.shotId || null;
  const eventRunId = (parsed && parsed.runId) || payload.runId || null;
  const eventNodeId = (parsed && parsed.nodeId) || payload.nodeId || null;
  const eventShotCode = payload.shotCode || '';

  if (effectiveType === 'shot_retake_armed') {
    if (eventRunId) {
      const matchedItem =
        state.queue.find(
          (r) => r.runId === eventRunId && (!eventNodeId || r.nodeId === eventNodeId),
        ) || state.queue.find((r) => r.runId === eventRunId);
      if (matchedItem) {
        state.selectedRunKey = getQueueItemKey(matchedItem);
      }
    }
    if (eventShotId) {
      state.selectedShotId = eventShotId;
    }
    showToast(
      `Retake Fix${eventShotCode ? ` cho ${eventShotCode}` : ''} đã gửi từ /bridge — Prompt mới đã cập nhật!`,
      'warn',
      5000,
    );
    fetchQueue();
    return;
  }

  if (effectiveType === 'take_updated') {
    // Trim re-extracts last_frame.png in-place at the same URL -> bust cached image so clean frame shows!
    if (payload.lastFrameUrl) {
      invalidateImageCacheUrl(payload.lastFrameUrl);
    } else {
      clearImageCache();
    }
    if (payload.autoWarpTrim || payload.trimmed || payload.trimEndSec !== undefined) {
      showToast(
        `Đã cắt đầu/đuôi lỗi AI & cập nhật last_frame.png sạch${eventShotCode ? ` (${eventShotCode})` : ''}.`,
        'success',
        3200,
      );
    }
    fetchQueue();
    return;
  }

  if (effectiveType === 'take_audited') {
    const score =
      typeof payload.overallScore === 'number'
        ? `${payload.overallScore.toFixed(1)}/10`
        : '';
    showToast(
      `Vision QA hoàn tất${eventShotCode ? ` (${eventShotCode})` : ''}${score ? ` · ${score}` : ''}.`,
      'default',
      3600,
    );
    fetchQueue();
    return;
  }

  if (effectiveType === 'take_ingested') {
    if (payload.lastFrameUrl) {
      invalidateImageCacheUrl(payload.lastFrameUrl);
    }
    fetchQueue();
    return;
  }

  if (effectiveType === 'run_resumed') {
    if (
      eventRunId &&
      state.armedState.armed &&
      state.armedState.runId === eventRunId &&
      (!eventNodeId || !state.armedState.nodeId || state.armedState.nodeId === eventNodeId)
    ) {
      sendBgMessage({
        type: 'SET_ARMED_STATE',
        payload: { armed: false, runId: eventRunId, nodeId: eventNodeId },
      }).then((res) => {
        if (res && res.ok && res.armedState) {
          state.armedState = res.armedState;
          renderWorkbench();
        }
      });
    }
    showToast('Luồng DAG đã tiếp tục chạy!', 'success', 3000);
    fetchQueue();
    return;
  }

  if (SSE_REFRESH_EVENTS.has(effectiveType) || SSE_REFRESH_EVENTS.has(eventName)) {
    fetchQueue();
  }
}

async function connectSseStream() {
  if (!state.paired || !state.extToken) return;

  if (state.sseAbortController) {
    state.sseAbortController.abort();
  }
  const controller = new AbortController();
  state.sseAbortController = controller;

  try {
    const res = await fetch(`${state.serverUrl}/api/bridge/extension/stream`, {
      method: 'GET',
      headers: {
        Accept: 'text/event-stream',
        'X-FlowForge-Ext-Token': state.extToken,
      },
      signal: controller.signal,
    });

    if (!res.ok || !res.body) {
      state.sseConnected = false;
      updateSyncModeBadge();
      if (res.status === 401 || res.status === 403) {
        setConnectionStatus('offline');
        return;
      }
      setConnectionStatus('reconnecting');
      scheduleSseReconnect();
      return;
    }

    state.sseConnected = true;
    state.sseBackoffMs = SSE_INITIAL_BACKOFF_MS;
    setConnectionStatus('connected');
    updateSyncModeBadge();

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      buffer = buffer.replace(/\r\n/g, '\n');
      let sepIndex = buffer.indexOf('\n\n');
      while (sepIndex !== -1) {
        const frame = buffer.slice(0, sepIndex);
        buffer = buffer.slice(sepIndex + 2);

        let eventName = 'message';
        const dataLines = [];
        for (const line of frame.split('\n')) {
          if (!line || line.startsWith(':')) continue;
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trim());
          }
        }
        if (dataLines.length > 0) {
          handleSseEvent(eventName, dataLines.join('\n'));
        }
        sepIndex = buffer.indexOf('\n\n');
      }
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
  } finally {
    if (state.sseAbortController === controller) {
      state.sseConnected = false;
      updateSyncModeBadge();
      if (state.paired) {
        setConnectionStatus('reconnecting');
        scheduleSseReconnect();
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Authenticated Image Fetch, PNG Clipboard Copy & 1-Click Save PNG
// ---------------------------------------------------------------------------

function invalidateImageCacheUrl(artifactUrl) {
  const fullUrl = resolveArtifactUrl(artifactUrl);
  if (!fullUrl) return;
  const existing = state.imageCache.get(fullUrl);
  if (existing && existing.objectUrl) {
    URL.revokeObjectURL(existing.objectUrl);
  }
  state.imageCache.delete(fullUrl);
}

function clearImageCache() {
  for (const entry of state.imageCache.values()) {
    if (entry && entry.objectUrl) {
      URL.revokeObjectURL(entry.objectUrl);
    }
  }
  state.imageCache.clear();
}

async function fetchAuthenticatedImage(artifactUrl, forceFresh = false) {
  const fullUrl = resolveArtifactUrl(artifactUrl);
  if (!fullUrl) return null;

  if (forceFresh) {
    invalidateImageCacheUrl(fullUrl);
  } else {
    const cached = state.imageCache.get(fullUrl);
    if (cached) return cached;
  }

  try {
    const res = await fetch(fullUrl, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        'X-FlowForge-Ext-Token': state.extToken,
      },
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;

    const objectUrl = URL.createObjectURL(blob);
    if (state.imageCache.size >= MAX_BLOB_CACHE_SIZE) {
      const oldestKey = state.imageCache.keys().next().value;
      if (oldestKey) {
        const evicted = state.imageCache.get(oldestKey);
        if (evicted && evicted.objectUrl) URL.revokeObjectURL(evicted.objectUrl);
        state.imageCache.delete(oldestKey);
      }
    }
    const entry = { blob, objectUrl };
    state.imageCache.set(fullUrl, entry);
    return entry;
  } catch {
    return null;
  }
}

async function convertBlobToPng(blob) {
  if (blob.type === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(bitmap, 0, 0);
    const pngBlob = await new Promise((resolve, reject) => {
      canvas.toBlob((out) => {
        if (out) resolve(out);
        else reject(new Error('PNG conversion failed'));
      }, 'image/png');
    });
    return pngBlob;
  } finally {
    bitmap.close();
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}

async function copyArtifactImageAsPng(artifactUrl, label = 'ảnh') {
  try {
    const entry = await fetchAuthenticatedImage(artifactUrl);
    if (!entry || !entry.blob) {
      showToast(`Không tải được ${label} từ FlowForge Studio.`, 'error');
      return;
    }
    const pngBlob = await convertBlobToPng(entry.blob);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    showToast(`Đã copy ${label} (PNG) — bấm Ctrl+V vào Google Flow!`, 'success');
  } catch (err) {
    showToast(
      `Không thể copy ảnh vào clipboard (${err instanceof Error ? err.message : 'lỗi trình duyệt'}).`,
      'warn',
    );
  }
}

async function downloadArtifactAsPng(artifactUrl, suggestedFilename, label = 'ảnh') {
  const fullUrl = resolveArtifactUrl(artifactUrl);
  if (!fullUrl) {
    showToast(`Không tìm thấy đường dẫn hợp lệ cho ${label}.`, 'error');
    return;
  }

  let downloadUrl = fullUrl;
  try {
    const entry = await fetchAuthenticatedImage(fullUrl);
    if (entry && entry.blob && entry.blob.type && entry.blob.type !== 'image/png') {
      const pngBlob = await convertBlobToPng(entry.blob);
      const dataUrl = await blobToDataUrl(pngBlob);
      if (dataUrl.startsWith('data:image/png;base64,')) {
        downloadUrl = dataUrl;
      }
    }
  } catch {
    // Fallback to direct loopback artifact URL
    downloadUrl = fullUrl;
  }

  const res = await sendBgMessage({
    type: 'DOWNLOAD_ARTIFACT_PNG',
    url: downloadUrl,
    filename: suggestedFilename || 'flowforge_asset.png',
  });

  if (res && res.ok) {
    showToast(`Đã lưu ${label} (${res.filename}) vào thư mục Downloads!`, 'success');
  } else {
    showToast((res && res.error) || `Không thể lưu ${label}.`, 'error');
  }
}

async function copyTextWithToast(text, label = 'nội dung') {
  if (!text) {
    showToast(`Chưa có ${label} để sao chép.`, 'warn');
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    showToast(`Đã copy ${label} vào clipboard!`, 'success', 2400);
  } catch {
    showToast(`Không thể copy ${label}.`, 'error');
  }
}

// ---------------------------------------------------------------------------
// Queue Selection & Continuity Resolvers
// ---------------------------------------------------------------------------

function getSelectedRun() {
  if (!state.queue.length) return null;
  return state.queue.find((r) => getQueueItemKey(r) === state.selectedRunKey) || state.queue[0];
}

function getSelectedShot(run) {
  const targetRun = run || getSelectedRun();
  if (!targetRun || !Array.isArray(targetRun.shots) || !targetRun.shots.length) return null;
  return targetRun.shots.find((s) => s.id === state.selectedShotId) || targetRun.shots[0];
}

function isArmedOnShot(run, shot) {
  const armed = state.armedState;
  const expMs = toEpochMs(armed.armedExpiresAt);
  if (!armed.armed || expMs <= Date.now() || !run || !shot) return false;
  if (armed.runId !== run.runId || armed.shotId !== shot.id) return false;
  if (armed.nodeId && run.nodeId && armed.nodeId !== run.nodeId) return false;
  return true;
}

function applyQueueSnapshot(queue) {
  state.queue = Array.isArray(queue) ? queue : [];

  if (!state.queue.length) {
    state.selectedRunKey = null;
    state.selectedShotId = null;
    renderWorkbench();
    return;
  }

  // Keep existing composite runId::nodeId selection if still active; else prefer armed run+node
  if (!state.selectedRunKey || !state.queue.some((r) => getQueueItemKey(r) === state.selectedRunKey)) {
    const armedRun =
      state.armedState.armed && state.armedState.runId
        ? state.queue.find(
            (r) =>
              r.runId === state.armedState.runId &&
              (!state.armedState.nodeId || r.nodeId === state.armedState.nodeId),
          ) || state.queue.find((r) => r.runId === state.armedState.runId)
        : null;
    state.selectedRunKey = getQueueItemKey(armedRun || state.queue[0]);
  }

  const run = getSelectedRun();
  if (run && Array.isArray(run.shots) && run.shots.length) {
    if (!state.selectedShotId || !run.shots.some((s) => s.id === state.selectedShotId)) {
      const armedShot =
        state.armedState.armed && state.armedState.shotId
          ? run.shots.find((s) => s.id === state.armedState.shotId)
          : null;
      const firstUnapproved = run.shots.find((s) => s.status !== 'approved');
      state.selectedShotId = (armedShot || firstUnapproved || run.shots[0]).id;
    }
  } else {
    state.selectedShotId = null;
  }

  renderWorkbench();
}

/**
 * Resolves the Start Frame (preferring shot.startFrameUrl for Ep N -> Ep N+1 Closing Hero Frame,
 * then shot.prevLastFrameUrl / shot.previousLastFrameUrl, then immediate predecessor's winning take).
 */
function resolveStartFrameInfo(run, shot) {
  if (!shot) return null;

  // 1. Explicit startFrameUrl (Ep N -> Ep N+1 Closing Hero Frame or assigned Start Frame)
  const explicitStartUrl =
    resolveArtifactUrl(shot.startFrameUrl) || resolveArtifactUrl(shot.startFramePath);
  if (explicitStartUrl) {
    const isEpCarry = Number(shot.shotIndex || 0) === 0;
    return {
      url: explicitStartUrl,
      badge: isEpCarry ? 'Hero Frame Tập trước' : 'Start Frame',
      badgeClass: 'badge badge-orange',
      title: isEpCarry
        ? 'Closing Hero Frame (Tập N → Tập N+1)'
        : `Start Frame · ${shot.shotCode}`,
      meta: isEpCarry
        ? 'Khung hình chốt tập trước — thả vào ô Start Frame của Google Flow để giữ liền mạch giữa 2 tập.'
        : 'Khung hình mở đầu được chỉ định sẵn cho shot này.',
      filename: `FlowForge_${sanitizeFileSlug(shot.shotCode, 'shot')}_start_frame.png`,
    };
  }

  // 2. Server-provided clean prevLastFrameUrl / previousLastFrameUrl
  const serverPrevUrl =
    resolveArtifactUrl(shot.prevLastFrameUrl) || resolveArtifactUrl(shot.previousLastFrameUrl);
  const idx = run && Array.isArray(run.shots) ? run.shots.findIndex((s) => s.id === shot.id) : -1;
  const prevShot = idx > 0 ? run.shots[idx - 1] : null;
  const prevTakes = prevShot && Array.isArray(prevShot.takes) ? prevShot.takes : [];
  const prevChosenTake =
    prevTakes.find((t) => t.id === prevShot.selectedTakeId && t.lastFrameUrl) ||
    [...prevTakes].reverse().find((t) => t.status !== 'rejected' && t.lastFrameUrl) ||
    null;

  const isPrevTrimmed = Boolean(
    prevChosenTake && (prevChosenTake.trimEndSec != null || Number(prevChosenTake.trimStartSec || 0) > 0),
  );

  if (serverPrevUrl) {
    return {
      url: serverPrevUrl,
      badge: isPrevTrimmed ? 'Clean Trimmed Last Frame' : 'Last Frame Shot trước',
      badgeClass: isPrevTrimmed ? 'badge badge-success' : 'badge badge-blue',
      title: prevShot ? `Last Frame của ${prevShot.shotCode}` : 'Last Frame của Shot trước',
      meta: isPrevTrimmed
        ? 'Đã cắt đuôi lỗi AI và trích xuất lại last_frame.png sạch — Copy/Lưu PNG để kéo vào Google Flow.'
        : 'Trích xuất từ take của shot trước — Copy PNG (Ctrl+V) hoặc Lưu PNG để nối mạch chuyển động.',
      filename: `FlowForge_${sanitizeFileSlug(prevShot ? prevShot.shotCode : shot.shotCode, 'prev')}_last_frame.png`,
    };
  }

  // 3. Local derivation strictly from immediate previous shot (idx - 1 ONLY — never leak across empty shots)
  if (prevChosenTake && prevChosenTake.lastFrameUrl) {
    const derivedUrl = resolveArtifactUrl(prevChosenTake.lastFrameUrl);
    if (derivedUrl) {
      return {
        url: derivedUrl,
        badge: isPrevTrimmed ? 'Clean Trimmed Last Frame' : 'Last Frame Shot trước',
        badgeClass: isPrevTrimmed ? 'badge badge-success' : 'badge badge-blue',
        title: `Last Frame của ${prevShot.shotCode} (v${prevChosenTake.takeNumber})`,
        meta: isPrevTrimmed
          ? 'Đã cắt đuôi lỗi AI và trích xuất lại frame sạch — sẵn sàng thả vào Google Flow.'
          : 'Khung hình cuối từ shot ngay trước — Copy PNG hoặc Lưu PNG chỉ với 1 chạm.',
        filename: `FlowForge_${sanitizeFileSlug(prevShot.shotCode, 'prev')}_v${prevChosenTake.takeNumber}_last_frame.png`,
      };
    }
  }

  return null;
}

function resolveEndFrameUrl(shot) {
  if (!shot) return null;
  return resolveArtifactUrl(shot.endFrameUrl) || resolveArtifactUrl(shot.endFramePath);
}

// ---------------------------------------------------------------------------
// Renderers
// ---------------------------------------------------------------------------

function setConnectionStatus(nextStatus) {
  state.connectionStatus = nextStatus;
  dom.connPill.className = 'status-pill';
  if (nextStatus === 'connected') {
    dom.connPill.classList.add('status-connected');
    dom.connPillText.textContent = 'Đã kết nối';
  } else if (nextStatus === 'reconnecting') {
    dom.connPill.classList.add('status-reconnecting');
    dom.connPillText.textContent = 'Đang đồng bộ...';
  } else if (nextStatus === 'offline') {
    dom.connPill.classList.add('status-offline');
    dom.connPillText.textContent = 'Mất kết nối';
  } else {
    dom.connPill.classList.add('status-idle');
    dom.connPillText.textContent = 'Chưa ghép nối';
  }
}

function updateSyncModeBadge() {
  if (!dom.syncModeBadge) return;
  if (state.sseConnected) {
    dom.syncModeBadge.textContent = 'Live SSE';
    dom.syncModeBadge.className = 'badge badge-live';
  } else {
    dom.syncModeBadge.textContent = 'Polling 5s';
    dom.syncModeBadge.className = 'badge badge-poll';
  }
}

function renderTopViewMode() {
  const showPairing = !state.paired || state.showingSettings;
  dom.pairingView.classList.toggle('hidden', !showPairing);
  dom.workbenchView.classList.toggle('hidden', showPairing);

  dom.pairedSummaryBox.classList.toggle('hidden', !state.paired);
  dom.pairedServerLabel.textContent = state.serverUrl;
}

function renderFlowTabStrip() {
  if (state.flowTab && state.flowTab.url) {
    dom.flowTabDot.classList.add('active');
    let hostLabel = 'flow.google';
    try {
      hostLabel = new URL(state.flowTab.url).hostname;
    } catch {
      // ignore
    }
    dom.flowTabStatus.textContent = state.flowTab.isActive
      ? `Đang mở Google Flow (${hostLabel})`
      : `Tab Google Flow sẵn sàng (${hostLabel})`;
    dom.openFlowBtn.textContent = state.flowTab.isActive ? 'Mở tab mới ↗' : 'Chuyển tới Flow ↗';
  } else {
    dom.flowTabDot.classList.remove('active');
    dom.flowTabStatus.textContent = 'Chưa mở tab Google Flow';
    dom.openFlowBtn.textContent = 'Mở Google Flow ↗';
  }
}

function renderCatchErrorCard() {
  const err = state.lastCatchError;
  if (!err) {
    dom.catchErrorCard.classList.add('hidden');
    return;
  }

  dom.catchErrorCard.classList.remove('hidden');
  if (err.code === 'PATH_OUTSIDE_ALLOWLIST') {
    dom.catchErrorTitle.textContent = 'Thư mục tải xuống chưa được cấp phép';
    dom.catchErrorMsg.textContent =
      'Chrome đang lưu video ngoài thư mục allowlist của FlowForge. Hãy cập nhật Allowed Downloads Folder trong Cài đặt (/settings) hoặc tải lên thủ công tại /bridge.';
  } else {
    dom.catchErrorTitle.textContent = 'Không thể tự động nạp video vừa tải';
    dom.catchErrorMsg.textContent = err.message || 'Đã xảy ra lỗi khi gửi tệp về FlowForge Studio.';
  }
  dom.catchErrorFile.textContent = err.filePath || err.fileName || '';
}

function renderCaughtTakeCard() {
  const caught = state.lastCaughtTake;
  if (!caught || !caught.take) {
    dom.caughtTakeCard.classList.add('hidden');
    return;
  }

  dom.caughtTakeCard.classList.remove('hidden');
  dom.approveCaughtBtn.disabled = false;
  dom.approveCaughtBtn.textContent = 'Duyệt Winner';
  dom.caughtShotLabel.textContent = `${caught.shotCode || 'Shot'} · v${caught.take.takeNumber || 1}`;
  dom.caughtSourceBadge.textContent = caught.source === 'manual' ? 'Thủ công' : 'Auto-Catch';
  dom.caughtFileName.textContent = caught.fileName || 'video.mp4';
  dom.caughtFileName.title = caught.filePath || caught.fileName || '';

  const m = caught.metrics || {};
  const parts = [];
  if (m.width && m.height) parts.push(`${m.width}×${m.height}`);
  if (typeof m.durationSec === 'number' && m.durationSec > 0) parts.push(`${m.durationSec.toFixed(1)}s`);
  if (typeof m.fps === 'number' && m.fps > 0) parts.push(`${Math.round(m.fps)} fps`);
  if (m.codec) parts.push(String(m.codec).toUpperCase());
  dom.caughtMetrics.textContent = parts.length ? parts.join(' · ') : 'Đã trích xuất ffprobe + last_frame.png';

  if (caught.shotLocked) {
    dom.caughtNextNotice.textContent = `🔒 Đang khóa ${caught.shotCode || 'Shot'} (Multi-Take A/B) — tải thêm take mới hoặc chọn Winner ở dưới.`;
    dom.caughtNextNotice.classList.remove('hidden');
  } else if (caught.nextShot && caught.nextShot.shotCode) {
    dom.caughtNextNotice.textContent = `Đã tự động bật Auto-Catch cho Shot tiếp theo: ${caught.nextShot.shotCode}`;
    dom.caughtNextNotice.classList.remove('hidden');
  } else {
    dom.caughtNextNotice.classList.add('hidden');
  }

  const lastFrameUrl = caught.lastFrameUrl || (caught.take && caught.take.lastFrameUrl) || null;
  dom.caughtLastFrameImg.classList.add('hidden');
  dom.caughtThumbBtns.classList.add('hidden');
  dom.caughtThumbFallback.classList.remove('hidden');
  dom.caughtThumbFallback.textContent = lastFrameUrl ? 'Đang tải frame...' : 'Chưa có frame';

  if (lastFrameUrl) {
    fetchAuthenticatedImage(lastFrameUrl).then((entry) => {
      if (!state.lastCaughtTake || state.lastCaughtTake.take?.id !== caught.take?.id) return;
      if (entry && entry.objectUrl) {
        dom.caughtLastFrameImg.src = entry.objectUrl;
        dom.caughtLastFrameImg.classList.remove('hidden');
        dom.caughtThumbFallback.classList.add('hidden');
        dom.caughtThumbBtns.classList.remove('hidden');
      } else {
        dom.caughtThumbFallback.textContent = 'Không tải được frame';
      }
    });
  }

  const runForTake =
    state.queue.find(
      (r) => r.runId === caught.runId && (!caught.nodeId || r.nodeId === caught.nodeId),
    ) ||
    state.queue.find((r) => r.runId === caught.runId) ||
    getSelectedRun();
  const prevSelectedTarget = dom.reassignShotSelect.value;
  dom.reassignShotSelect.innerHTML = '';
  const shots = (runForTake && Array.isArray(runForTake.shots) ? runForTake.shots : []).filter(
    (s) => s.id !== caught.shotId,
  );
  if (shots.length > 0) {
    for (const s of shots) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = `${s.shotCode} — ${getFlowModeDisplay(s, runForTake)}`;
      if (s.id === prevSelectedTarget) opt.selected = true;
      dom.reassignShotSelect.appendChild(opt);
    }
    dom.toggleReassignBtn.disabled = false;
  } else {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'Không có shot khác';
    dom.reassignShotSelect.appendChild(opt);
    dom.toggleReassignBtn.disabled = true;
    dom.reassignRow.classList.add('hidden');
  }
}

function renderArmedBox(run, shot) {
  const armed = state.armedState;
  const now = Date.now();
  const expMs = toEpochMs(armed.armedExpiresAt);
  const isArmedValid = Boolean(armed.armed && expMs > now);
  const isArmedOnThisShot = isArmedOnShot(run, shot);

  dom.armBox.classList.toggle('arm-on', isArmedOnThisShot);
  dom.armBox.classList.toggle('arm-off', !isArmedOnThisShot);

  if (isArmedOnThisShot) {
    dom.armStatusTitle.textContent = state.lockShot
      ? `AUTO-CATCH (KHÓA A/B) · ${shot.shotCode}`
      : `ĐANG BẬT AUTO-CATCH · ${shot.shotCode}`;
    dom.armCountdown.textContent = formatCountdown(expMs - now);
    dom.armCountdown.classList.remove('hidden');
    dom.armStatusDesc.textContent = state.lockShot
      ? 'Đang khóa Shot — mọi video tải từ Google Flow sẽ nạp thành v1, v2, v3 cho shot này mà không tự nhảy shot.'
      : 'Tải video từ Google Flow xuống — Extension sẽ tự động bắt, trích xuất last_frame.png và chuyển sang shot kế tiếp.';
    dom.toggleArmBtn.textContent = 'Tắt Auto-Catch';
  } else if (isArmedValid) {
    dom.armStatusTitle.textContent = `Đang bật cho ${armed.shotCode || 'shot khác'}`;
    dom.armCountdown.textContent = formatCountdown(expMs - now);
    dom.armCountdown.classList.remove('hidden');
    dom.armStatusDesc.textContent = `Bấm nút bên cạnh để chuyển Auto-Catch sang shot ${shot ? shot.shotCode : ''}.`;
    dom.toggleArmBtn.textContent = `Chuyển sang ${shot ? shot.shotCode : 'Shot này'}`;
  } else {
    dom.armStatusTitle.textContent = 'Auto-Catch đang tắt';
    dom.armCountdown.classList.add('hidden');
    dom.armStatusDesc.textContent =
      'Bật trước khi bấm tải video từ Google Flow để tự động nạp vào shot này (hiệu lực 30 phút).';
    dom.toggleArmBtn.textContent = 'Bật Auto-Catch';
  }

  // Sync Lock Shot (Multi-Take A/B) UI
  dom.lockShotToggle.checked = Boolean(state.lockShot);
  dom.lockShotRow.classList.toggle('locked', Boolean(state.lockShot));
  dom.lockShotBadge.textContent = state.lockShot ? 'Đang khóa' : 'Tắt';
  dom.lockShotBadge.className = state.lockShot ? 'badge badge-warn' : 'badge badge-neutral';
  dom.lockShotHint.textContent = state.lockShot
    ? 'Auto-Catch sẽ giữ nguyên Shot này để bắt nhiều Take A/B (v1, v2, v3).'
    : 'Tắt tự chuyển Shot để quay 2–3 take A/B trên cùng một shot.';
}

function renderFlowRecipeAndRefGuard(run, shot, refCapInfo, startFrameInfo) {
  const modeMeta = getFlowModeMeta(shot, run);
  const steps = [];

  if (modeMeta.kind === 'frames') {
    steps.push(
      startFrameInfo
        ? `Bước trên Flow: Chọn "Frames to Video" · Thả Start Frame bên dưới vào ô khung đầu → Dán Prompt → Bấm Generate.`
        : `Bước trên Flow: Chọn "Frames to Video" · Chuẩn bị Start/End Frame → Dán Prompt → Bấm Generate.`,
    );
  } else if (modeMeta.kind === 'extend') {
    steps.push(
      `Bước trên Flow: Mở clip liền trước trên Google Flow → Chọn "Extend" → Dán Prompt nối tiếp chuyển động.`,
    );
  } else if (modeMeta.kind === 't2v') {
    steps.push(
      `Bước trên Flow: Chọn "Text to Video" · Không cần ảnh tham chiếu → Dán Prompt → Bấm Generate.`,
    );
  } else {
    steps.push(
      `Bước trên Flow: Chọn "Ingredients to Video" · Dùng tối đa ${refCapInfo.effectiveCap} ảnh tham chiếu (${refCapInfo.modelLabel}) bên dưới → Dán Prompt → Bấm Generate.`,
    );
  }

  dom.flowRecipeBox.innerHTML = '';
  const stepEl = document.createElement('div');
  stepEl.className = 'recipe-step';
  stepEl.textContent = steps[0];
  dom.flowRecipeBox.appendChild(stepEl);

  const narration =
    (typeof shot.narrationVi === 'string' && shot.narrationVi.trim()) ||
    (typeof shot.subtitleText === 'string' && shot.subtitleText.trim()) ||
    '';
  if (narration) {
    const narEl = document.createElement('div');
    narEl.className = 'recipe-narration';
    narEl.textContent = `🎙 Lời thoại (VO): “${narration}”`;
    dom.flowRecipeBox.appendChild(narEl);
  }
  dom.flowRecipeBox.classList.remove('hidden');

  if (refCapInfo.warningText) {
    dom.refCapWarning.textContent = `⚠ ${refCapInfo.warningText}`;
    dom.refCapWarning.className =
      refCapInfo.severity === 'error' ? 'alert alert-error' : 'alert alert-warn';
    dom.refCapWarning.classList.remove('hidden');
  } else {
    dom.refCapWarning.classList.add('hidden');
  }
}

function renderStartFrameCard(run, shot, startFrameInfo) {
  dom.startFrameContainer.innerHTML = '';
  const endFrameUrl = resolveEndFrameUrl(shot);

  if (!startFrameInfo && !endFrameUrl) {
    dom.startFrameSourceBadge.textContent = 'Chưa có';
    dom.startFrameSourceBadge.className = 'badge badge-neutral';
    const empty = document.createElement('div');
    empty.className = 'assets-empty';
    empty.textContent =
      'Chưa có Start Frame hoặc Last Frame từ shot trước. Sau khi bắt/cắt xong shot trước, ảnh last_frame.png sạch sẽ tự hiện tại đây.';
    dom.startFrameContainer.appendChild(empty);
    return;
  }

  const currentShotId = shot.id;

  if (startFrameInfo) {
    dom.startFrameSourceBadge.textContent = startFrameInfo.badge;
    dom.startFrameSourceBadge.className = startFrameInfo.badgeClass;

    const card = document.createElement('div');
    card.className = 'start-frame-card';

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'start-frame-thumb-wrap';

    const img = document.createElement('img');
    img.className = 'start-frame-thumb hidden';
    img.alt = startFrameInfo.title;

    const fallback = document.createElement('div');
    fallback.className = 'start-frame-fallback';
    fallback.textContent = 'Đang tải...';

    thumbWrap.appendChild(img);
    thumbWrap.appendChild(fallback);

    const body = document.createElement('div');
    body.className = 'start-frame-body';

    const topCopy = document.createElement('div');
    const titleEl = document.createElement('div');
    titleEl.className = 'start-frame-title';
    titleEl.textContent = startFrameInfo.title;

    const metaEl = document.createElement('div');
    metaEl.className = 'start-frame-meta';
    metaEl.textContent = startFrameInfo.meta;

    topCopy.appendChild(titleEl);
    topCopy.appendChild(metaEl);

    const actions = document.createElement('div');
    actions.className = 'start-frame-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-primary btn-xs';
    copyBtn.textContent = 'Copy PNG';
    copyBtn.addEventListener('click', () => {
      copyArtifactImageAsPng(startFrameInfo.url, startFrameInfo.title);
    });

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-secondary btn-xs';
    saveBtn.textContent = 'Lưu PNG';
    saveBtn.addEventListener('click', () => {
      downloadArtifactAsPng(startFrameInfo.url, startFrameInfo.filename, startFrameInfo.title);
    });

    actions.appendChild(copyBtn);
    actions.appendChild(saveBtn);

    body.appendChild(topCopy);
    body.appendChild(actions);

    card.appendChild(thumbWrap);
    card.appendChild(body);
    dom.startFrameContainer.appendChild(card);

    fetchAuthenticatedImage(startFrameInfo.url).then((entry) => {
      if (state.selectedShotId !== currentShotId) return;
      if (entry && entry.objectUrl) {
        img.src = entry.objectUrl;
        img.classList.remove('hidden');
        fallback.classList.add('hidden');
      } else {
        fallback.textContent = 'Không có preview';
      }
    });
  } else {
    dom.startFrameSourceBadge.textContent = 'End Frame';
    dom.startFrameSourceBadge.className = 'badge badge-blue';
  }

  if (endFrameUrl) {
    const endRow = document.createElement('div');
    endRow.className = 'end-frame-chip-row';

    const endLabel = document.createElement('span');
    endLabel.className = 'muted-xs';
    endLabel.textContent = `🎯 End Frame (${shot.shotCode})`;

    const endBtns = document.createElement('div');
    endBtns.style.display = 'flex';
    endBtns.style.gap = '5px';

    const copyEndBtn = document.createElement('button');
    copyEndBtn.type = 'button';
    copyEndBtn.className = 'btn btn-secondary btn-xs';
    copyEndBtn.textContent = 'Copy PNG';
    copyEndBtn.addEventListener('click', () => {
      copyArtifactImageAsPng(endFrameUrl, `End Frame ${shot.shotCode}`);
    });

    const saveEndBtn = document.createElement('button');
    saveEndBtn.type = 'button';
    saveEndBtn.className = 'btn btn-ghost btn-xs';
    saveEndBtn.textContent = 'Lưu PNG';
    saveEndBtn.addEventListener('click', () => {
      downloadArtifactAsPng(
        endFrameUrl,
        `FlowForge_${sanitizeFileSlug(shot.shotCode, 'shot')}_end_frame.png`,
        `End Frame ${shot.shotCode}`,
      );
    });

    endBtns.appendChild(copyEndBtn);
    endBtns.appendChild(saveEndBtn);
    endRow.appendChild(endLabel);
    endRow.appendChild(endBtns);
    dom.startFrameContainer.appendChild(endRow);
  }
}

function collectVisualBibleIngredients(run, shot) {
  const runIngredients = Array.isArray(run && run.ingredients) ? run.ingredients : [];
  const refIds = new Set(Array.isArray(shot && shot.referenceAssetIds) ? shot.referenceAssetIds : []);

  const mapped = runIngredients.map((ing) => {
    const resolvedUrl = resolveArtifactUrl(ing && ing.previewUrl);
    const isShotRef =
      refIds.size > 0 ? refIds.has(ing.id) : Boolean(ing && ing.isShotReferenced);
    return {
      id: String((ing && ing.id) || ''),
      name: String((ing && ing.name) || 'Ingredient'),
      roleLabel:
        (ing && ing.roleTag && String(ing.roleTag).trim()) ||
        ASSET_TYPE_LABELS[String((ing && ing.assetType) || '')] ||
        String((ing && ing.assetType) || 'Ingredient'),
      promptToken: String((ing && ing.promptToken) || '').trim(),
      url: resolvedUrl,
      isShotRef,
    };
  });

  // Shot Refs first, then Bible Fallbacks
  mapped.sort((a, b) => (a.isShotRef === b.isShotRef ? 0 : a.isShotRef ? -1 : 1));
  return mapped;
}

function renderAssetsStrip(run, shot) {
  dom.assetsStrip.innerHTML = '';
  const ingredients = collectVisualBibleIngredients(run, shot);
  const shotRefCount = ingredients.filter((i) => i.isShotRef).length;
  dom.assetsCountLabel.textContent =
    shotRefCount > 0
      ? `${shotRefCount} Shot Ref · ${ingredients.length} tổng`
      : `${ingredients.length} ảnh`;

  if (!ingredients.length) {
    const empty = document.createElement('div');
    empty.className = 'assets-empty';
    empty.textContent =
      'Chưa có ảnh Visual Bible Ingredients cho Episode này. Tải chân dung nhân vật / bối cảnh trong trang Visual Bible để đồng bộ ngay tại đây.';
    dom.assetsStrip.appendChild(empty);
    return;
  }

  const currentShotId = shot.id;
  for (const ing of ingredients) {
    const card = document.createElement('div');
    card.className = 'asset-card';

    const thumbBox = document.createElement('div');
    thumbBox.className = 'asset-thumb-box';

    const img = document.createElement('img');
    img.className = 'asset-thumb-img hidden';
    img.alt = ing.name;

    const placeholder = document.createElement('div');
    placeholder.className = 'asset-thumb-placeholder';
    placeholder.textContent = ing.url ? 'Đang tải...' : 'Chưa có ảnh';

    const roleTag = document.createElement('span');
    roleTag.className = 'asset-kind-tag';
    roleTag.textContent = ing.roleLabel;

    const sourceBadge = document.createElement('span');
    sourceBadge.className = `asset-source-badge ${ing.isShotRef ? 'asset-source-shot' : 'asset-source-bible'}`;
    sourceBadge.textContent = ing.isShotRef ? 'Shot Ref' : 'Bible Fallback';

    thumbBox.appendChild(img);
    thumbBox.appendChild(placeholder);
    thumbBox.appendChild(roleTag);
    thumbBox.appendChild(sourceBadge);

    const foot = document.createElement('div');
    foot.className = 'asset-card-foot';

    const nameEl = document.createElement('div');
    nameEl.className = 'asset-name';
    nameEl.textContent = ing.name;
    nameEl.title = ing.name;
    foot.appendChild(nameEl);

    if (ing.promptToken) {
      const tokenEl = document.createElement('div');
      tokenEl.className = 'asset-token-preview';
      tokenEl.textContent = ing.promptToken;
      tokenEl.title = ing.promptToken;
      foot.appendChild(tokenEl);
    }

    const tokenBtn = document.createElement('button');
    tokenBtn.type = 'button';
    tokenBtn.className = 'btn btn-ghost asset-btn-mini btn-full';
    tokenBtn.textContent = ing.promptToken ? 'Copy Token' : 'Copy Tên';
    tokenBtn.title = ing.promptToken || ing.name;
    tokenBtn.addEventListener('click', () => {
      copyTextWithToast(
        ing.promptToken || ing.name,
        ing.promptToken ? `promptToken (${ing.name})` : ing.name,
      );
    });
    foot.appendChild(tokenBtn);

    const imgBtnRow = document.createElement('div');
    imgBtnRow.className = 'asset-btn-row';

    const copyPngBtn = document.createElement('button');
    copyPngBtn.type = 'button';
    copyPngBtn.className = 'btn btn-secondary asset-btn-mini';
    copyPngBtn.textContent = 'Copy PNG';
    copyPngBtn.disabled = !ing.url;
    copyPngBtn.addEventListener('click', () => {
      if (ing.url) copyArtifactImageAsPng(ing.url, ing.name);
    });

    const savePngBtn = document.createElement('button');
    savePngBtn.type = 'button';
    savePngBtn.className = 'btn btn-secondary asset-btn-mini';
    savePngBtn.textContent = 'Lưu PNG';
    savePngBtn.disabled = !ing.url;
    savePngBtn.addEventListener('click', () => {
      if (ing.url) {
        downloadArtifactAsPng(
          ing.url,
          `FlowForge_Ingredient_${sanitizeFileSlug(ing.name, 'ref')}.png`,
          ing.name,
        );
      }
    });

    imgBtnRow.appendChild(copyPngBtn);
    imgBtnRow.appendChild(savePngBtn);
    foot.appendChild(imgBtnRow);

    card.appendChild(thumbBox);
    card.appendChild(foot);
    dom.assetsStrip.appendChild(card);

    if (ing.url) {
      fetchAuthenticatedImage(ing.url).then((entry) => {
        if (state.selectedShotId !== currentShotId) return;
        if (entry && entry.objectUrl) {
          img.src = entry.objectUrl;
          img.classList.remove('hidden');
          placeholder.classList.add('hidden');
        } else {
          placeholder.textContent = 'Không có preview';
        }
      });
    }
  }
}

function getAuditFromTake(take) {
  if (!take) return null;
  const audit = take.auditReport || take.audit || null;
  return audit && typeof audit === 'object' ? audit : null;
}

function computeSafeWarpTrimBounds(take, audit) {
  const dur = Math.max(0.4, Number(take && take.durationSec) || 4);
  const recStart =
    audit && typeof audit.recommendedTrimStartSec === 'number' && audit.recommendedTrimStartSec >= 0
      ? audit.recommendedTrimStartSec
      : null;
  const recEnd =
    audit && typeof audit.recommendedTrimEndSec === 'number' && audit.recommendedTrimEndSec > 0
      ? audit.recommendedTrimEndSec
      : null;

  let trimStartSec = recStart != null ? recStart : dur > 1.2 ? 0.4 : dur > 0.65 ? 0.1 : 0;
  let trimEndSec = recEnd != null ? recEnd : dur > 1.2 ? dur - 0.4 : dur > 0.65 ? dur - 0.1 : dur;

  trimStartSec = Math.max(0, Math.min(trimStartSec, Math.max(0, dur - 0.4)));
  trimEndSec = Math.min(dur, Math.max(trimStartSec + 0.4, trimEndSec));

  return {
    trimStartSec: Number(trimStartSec.toFixed(2)),
    trimEndSec: Number(trimEndSec.toFixed(2)),
  };
}

function renderShotTakes(shot) {
  const takes = Array.isArray(shot && shot.takes) ? shot.takes : [];
  if (!takes.length) {
    dom.shotTakesSection.classList.add('hidden');
    return;
  }

  dom.shotTakesSection.classList.remove('hidden');
  dom.shotTakesCount.textContent = `${takes.length} takes`;
  dom.takesStripBar.innerHTML = '';
  dom.activeTakeDetail.innerHTML = '';

  const sortedTakes = [...takes].sort((a, b) => Number(a.takeNumber || 0) - Number(b.takeNumber || 0));

  // Pick currently focused take for this shot: stored selection -> winner -> latest take
  const savedTakeId = state.selectedTakeByShot.get(shot.id);
  let activeTake = sortedTakes.find((t) => t.id === savedTakeId) || null;
  if (!activeTake && shot.selectedTakeId) {
    activeTake = sortedTakes.find((t) => t.id === shot.selectedTakeId) || null;
  }
  if (!activeTake) {
    activeTake = sortedTakes[sortedTakes.length - 1];
  }
  if (activeTake) {
    state.selectedTakeByShot.set(shot.id, activeTake.id);
  }

  // Render horizontal v1 / v2 / v3 pills
  for (const take of sortedTakes) {
    const isWinner = take.id === shot.selectedTakeId || take.status === 'approved';
    const isRejected = take.status === 'rejected';
    const isSelected = activeTake && take.id === activeTake.id;
    const isTrimmed = take.trimEndSec != null || Number(take.trimStartSec || 0) > 0;
    const audit = getAuditFromTake(take);

    const pill = document.createElement('button');
    pill.type = 'button';
    pill.role = 'tab';
    pill.className = `take-pill${isSelected ? ' selected' : ''}${isWinner ? ' winner' : ''}${isRejected ? ' rejected' : ''}`;

    const prefix = isWinner ? '★ ' : isRejected ? '✕ ' : '';
    const trimIcon = isTrimmed ? ' ✂' : '';
    const labelSpan = document.createElement('span');
    labelSpan.textContent = `${prefix}v${take.takeNumber}${trimIcon}`;
    pill.appendChild(labelSpan);

    if (audit && typeof audit.overallScore === 'number') {
      const scoreSpan = document.createElement('span');
      scoreSpan.className = 'take-pill-score';
      scoreSpan.textContent = audit.overallScore.toFixed(1);
      pill.appendChild(scoreSpan);
    }

    pill.addEventListener('click', () => {
      state.selectedTakeByShot.set(shot.id, take.id);
      renderShotTakes(shot);
    });
    dom.takesStripBar.appendChild(pill);
  }

  if (!activeTake) return;

  // Render focused take detail card
  const isWinner = activeTake.id === shot.selectedTakeId || activeTake.status === 'approved';
  const isRejected = activeTake.status === 'rejected';
  const isTrimmed = activeTake.trimEndSec != null || Number(activeTake.trimStartSec || 0) > 0;
  const audit = getAuditFromTake(activeTake);
  const currentShotId = shot.id;
  const currentTakeId = activeTake.id;

  const topRow = document.createElement('div');
  topRow.className = 'take-detail-top';

  const thumbWrap = document.createElement('div');
  thumbWrap.className = 'take-detail-thumb-wrap';

  const thumbImg = document.createElement('img');
  thumbImg.className = 'take-detail-thumb hidden';
  thumbImg.alt = `Last frame Take v${activeTake.takeNumber}`;

  const thumbFallback = document.createElement('div');
  thumbFallback.className = 'take-detail-thumb-fallback';
  thumbFallback.textContent = activeTake.lastFrameUrl ? 'Đang tải...' : 'Không có frame';

  thumbWrap.appendChild(thumbImg);
  thumbWrap.appendChild(thumbFallback);

  if (activeTake.lastFrameUrl) {
    const overlay = document.createElement('div');
    overlay.className = 'thumb-overlay-btns';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'thumb-copy-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.title = 'Copy last_frame.png';
    copyBtn.addEventListener('click', () => {
      copyArtifactImageAsPng(activeTake.lastFrameUrl, `Last Frame v${activeTake.takeNumber}`);
    });

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'thumb-copy-btn thumb-save-btn';
    saveBtn.textContent = 'Lưu';
    saveBtn.title = 'Lưu last_frame.png';
    saveBtn.addEventListener('click', () => {
      downloadArtifactAsPng(
        activeTake.lastFrameUrl,
        `FlowForge_${sanitizeFileSlug(shot.shotCode, 'shot')}_v${activeTake.takeNumber}_last_frame.png`,
        `Last Frame v${activeTake.takeNumber}`,
      );
    });

    overlay.appendChild(copyBtn);
    overlay.appendChild(saveBtn);
    thumbWrap.appendChild(overlay);

    fetchAuthenticatedImage(activeTake.lastFrameUrl).then((entry) => {
      if (state.selectedShotId !== currentShotId) return;
      if (state.selectedTakeByShot.get(currentShotId) !== currentTakeId) return;
      if (entry && entry.objectUrl) {
        thumbImg.src = entry.objectUrl;
        thumbImg.classList.remove('hidden');
        thumbFallback.classList.add('hidden');
      } else {
        thumbFallback.textContent = 'Lỗi ảnh';
      }
    });
  }

  const infoCol = document.createElement('div');
  infoCol.className = 'take-detail-info';

  const titleLine = document.createElement('div');
  titleLine.className = 'take-row-title';
  titleLine.textContent = `Take v${activeTake.takeNumber} · ${activeTake.resolution || '720p'} · ${Number(activeTake.durationSec || 0).toFixed(1)}s`;
  infoCol.appendChild(titleLine);

  const badgesRow = document.createElement('div');
  badgesRow.className = 'take-detail-badges';

  const statusBadge = document.createElement('span');
  if (isWinner) {
    statusBadge.className = 'badge badge-success';
    statusBadge.textContent = '★ Winner';
  } else if (isRejected) {
    statusBadge.className = 'badge badge-danger';
    statusBadge.textContent = 'Đã loại (Retake)';
  } else {
    statusBadge.className = 'badge badge-orange';
    statusBadge.textContent = 'Chờ duyệt QA';
  }
  badgesRow.appendChild(statusBadge);

  if (isTrimmed) {
    const trimStart = Number(activeTake.trimStartSec || 0).toFixed(2);
    const trimEnd =
      activeTake.trimEndSec != null
        ? Number(activeTake.trimEndSec).toFixed(2)
        : Number(activeTake.durationSec || 0).toFixed(2);
    const trimBadge = document.createElement('span');
    trimBadge.className = 'badge badge-blue';
    trimBadge.textContent = `✂ ${trimStart}s–${trimEnd}s`;
    badgesRow.appendChild(trimBadge);
  }

  infoCol.appendChild(badgesRow);

  if (activeTake.rerollReason) {
    const reasonEl = document.createElement('div');
    reasonEl.className = 'take-row-meta';
    reasonEl.textContent = `Lý do quay lại: ${activeTake.rerollReason}`;
    infoCol.appendChild(reasonEl);
  }

  topRow.appendChild(thumbWrap);
  topRow.appendChild(infoCol);
  dom.activeTakeDetail.appendChild(topRow);

  // Action buttons: Chọn làm Winner + Cắt đầu/đuôi lỗi AI
  const actionRow = document.createElement('div');
  actionRow.className = 'take-detail-actions';

  const selectWinnerBtn = document.createElement('button');
  selectWinnerBtn.type = 'button';
  selectWinnerBtn.className = isWinner ? 'btn btn-success btn-xs' : 'btn btn-primary btn-xs';
  selectWinnerBtn.textContent = isWinner ? '★ Đang là Winner' : 'Chọn làm Winner';
  selectWinnerBtn.disabled = isWinner;
  selectWinnerBtn.addEventListener('click', () => selectWinnerTake(activeTake, selectWinnerBtn));
  actionRow.appendChild(selectWinnerBtn);

  const trimWarpBtn = document.createElement('button');
  trimWarpBtn.type = 'button';
  trimWarpBtn.className = 'btn btn-secondary btn-xs';
  trimWarpBtn.textContent = '✂ Cắt đầu/đuôi lỗi AI';
  trimWarpBtn.title = 'Tự động cắt 0.4s đầu/đuôi lỗi biến dạng AI và trích xuất lại last_frame.png sạch';
  trimWarpBtn.addEventListener('click', () => autoTrimTakeWarp(activeTake, audit, trimWarpBtn));
  actionRow.appendChild(trimWarpBtn);

  dom.activeTakeDetail.appendChild(actionRow);

  // Inline Vision QA Verdict + 1-click "Áp dụng Retake Fix"
  if (audit) {
    const score = typeof audit.overallScore === 'number' ? audit.overallScore : null;
    const verdictClass =
      score === null ? '' : score >= 7.5 ? 'qa-pass' : score >= 5.5 ? 'qa-warn' : 'qa-fail';

    const qaBox = document.createElement('div');
    qaBox.className = `qa-verdict-box ${verdictClass}`;

    const qaHead = document.createElement('div');
    qaHead.className = 'qa-verdict-head';

    const qaTitle = document.createElement('strong');
    qaTitle.style.fontSize = '12.5px';
    qaTitle.textContent = audit.visionScored
      ? '👁 Vision QA Verdict'
      : score !== null
        ? '📋 Manual QA Verdict'
        : '📋 QA Report (Dry-Run)';

    const qaBadge = document.createElement('span');
    if (score !== null) {
      qaBadge.className =
        score >= 7.5 ? 'badge badge-success' : score >= 5.5 ? 'badge badge-warn' : 'badge badge-danger';
      qaBadge.textContent = `${score.toFixed(1)} / 10`;
    } else {
      qaBadge.className = 'badge badge-neutral';
      qaBadge.textContent = 'Chưa chấm Vision';
    }

    qaHead.appendChild(qaTitle);
    qaHead.appendChild(qaBadge);
    qaBox.appendChild(qaHead);

    const recText =
      (typeof audit.recommendation === 'string' && audit.recommendation.trim()) ||
      (typeof audit.honestNotice === 'string' && audit.honestNotice.trim()) ||
      '';
    if (recText) {
      const recEl = document.createElement('div');
      recEl.className = 'qa-verdict-rec';
      recEl.textContent = recText;
      qaBox.appendChild(recEl);
    }

    const defects = Array.isArray(audit.defects) ? audit.defects : [];
    if (defects.length > 0) {
      const defectsList = document.createElement('div');
      defectsList.className = 'qa-defects-list';
      for (const d of defects.slice(0, 4)) {
        const item = document.createElement('div');
        const sev = String((d && d.severity) || '').toLowerCase();
        item.className = `qa-defect-item${sev === 'high' || sev === 'critical' || sev === 'error' ? ' qa-defect-high' : ''}`;
        const axisPrefix = d && d.axis ? `[${d.axis}] ` : '';
        item.textContent = `${axisPrefix}${(d && d.description) || String(d)}`;
        defectsList.appendChild(item);
      }
      qaBox.appendChild(defectsList);
    }

    const retakePrompt =
      typeof audit.retakeFixPrompt === 'string' ? audit.retakeFixPrompt.trim() : '';
    if (retakePrompt) {
      const retakePreview = document.createElement('div');
      retakePreview.className = 'qa-retake-preview';
      retakePreview.textContent = retakePrompt;
      qaBox.appendChild(retakePreview);
    }

    const shouldOfferRetake =
      Boolean(retakePrompt) ||
      defects.length > 0 ||
      (score !== null && score < 7.5);

    if (shouldOfferRetake) {
      const retakeActions = document.createElement('div');
      retakeActions.className = 'qa-retake-actions';

      const applyRetakeBtn = document.createElement('button');
      applyRetakeBtn.type = 'button';
      applyRetakeBtn.className = 'btn btn-primary btn-xs';
      applyRetakeBtn.textContent = '🔄 Áp dụng Retake Fix';
      applyRetakeBtn.addEventListener('click', () =>
        applyRetakeFix(activeTake, shot, audit, applyRetakeBtn),
      );
      retakeActions.appendChild(applyRetakeBtn);

      if (retakePrompt) {
        const copyRetakeBtn = document.createElement('button');
        copyRetakeBtn.type = 'button';
        copyRetakeBtn.className = 'btn btn-ghost btn-xs';
        copyRetakeBtn.textContent = 'Copy Fix Prompt';
        copyRetakeBtn.addEventListener('click', () => {
          copyTextWithToast(retakePrompt, 'Retake Fix Prompt');
        });
        retakeActions.appendChild(copyRetakeBtn);
      }

      qaBox.appendChild(retakeActions);
    }

    dom.activeTakeDetail.appendChild(qaBox);
  }
}

function renderWorkbench() {
  renderTopViewMode();
  renderCatchErrorCard();
  renderCaughtTakeCard();
  updateSyncModeBadge();

  if (!state.queue.length) {
    dom.emptyQueueCard.classList.remove('hidden');
    dom.activeQueueArea.classList.add('hidden');
    return;
  }

  dom.emptyQueueCard.classList.add('hidden');
  dom.activeQueueArea.classList.remove('hidden');

  // Populate Run dropdown keyed by composite `${item.runId}::${item.nodeId}`
  dom.runSelect.innerHTML = '';
  for (const r of state.queue) {
    const opt = document.createElement('option');
    const key = getQueueItemKey(r);
    opt.value = key;
    opt.textContent = formatRunOptionLabel(r);
    if (key === state.selectedRunKey) opt.selected = true;
    dom.runSelect.appendChild(opt);
  }

  const run = getSelectedRun();
  const shot = getSelectedShot(run);

  // Show dual-bridge subline when a run has multiple paused bridge nodes (e.g. C3 Hooks + Body)
  const siblingBridges = run
    ? state.queue.filter((item) => item.runId === run.runId)
    : [];
  if (run && siblingBridges.length > 1) {
    dom.runNodeSubline.textContent = `Đang mở: ${formatNodeLabel(run)} (${run.nodeId}) · Run có ${siblingBridges.length} điểm cầu nối song song`;
    dom.runNodeSubline.classList.remove('hidden');
  } else {
    dom.runNodeSubline.classList.add('hidden');
  }

  // Render Shot pills
  dom.shotPillsContainer.innerHTML = '';
  for (const s of (run && run.shots) || []) {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.role = 'tab';
    const isSelected = shot && s.id === shot.id;
    const isArmedThis = isArmedOnShot(run, s);
    pill.className = `shot-pill${isSelected ? ' selected' : ''}${isArmedThis ? ' armed-pill' : ''}`;

    if (isArmedThis) {
      const dot = document.createElement('span');
      dot.className = 'pill-armed-dot';
      pill.appendChild(dot);
    }

    const icon = s.status === 'approved' ? '✓ ' : s.takes && s.takes.length ? '● ' : '';
    const takesSuffix = s.takes && s.takes.length > 1 ? ` (${s.takes.length})` : '';
    const label = document.createElement('span');
    label.textContent = `${icon}${s.shotCode}${takesSuffix}`;
    pill.appendChild(label);

    pill.addEventListener('click', () => {
      state.selectedShotId = s.id;
      renderWorkbench();
    });
    dom.shotPillsContainer.appendChild(pill);
  }

  if (!shot) {
    dom.shotCodeTitle.textContent = 'Chưa có Shot';
    dom.flowModeBadge.textContent = 'Trống';
    dom.flowModeBadge.className = 'badge badge-neutral';
    dom.shotStatusBadge.textContent = 'Chờ tạo Shot';
    dom.shotStatusBadge.className = 'badge badge-neutral';
    dom.shotMetaChips.innerHTML = '';
    dom.flowRecipeBox.classList.add('hidden');
    dom.refCapWarning.classList.add('hidden');
    renderArmedBox(run, null);
    if (dom.toggleArmBtn) dom.toggleArmBtn.disabled = true;
    dom.promptTextBox.textContent =
      'Lượt chạy này chưa có Shot nào. Hãy thêm Shot tại /bridge hoặc tạo trọn bộ bằng AI Autopilot.';
    dom.promptCharCount.textContent = '0 ký tự';
    dom.negativePromptBox.textContent = '';
    dom.negativePromptBox.classList.add('hidden');
    dom.startFrameSourceBadge.textContent = 'Chưa có';
    dom.startFrameSourceBadge.className = 'badge badge-neutral';
    dom.startFrameContainer.innerHTML = '';
    dom.assetsStrip.innerHTML = '';
    dom.assetsCountLabel.textContent = '0 ảnh';
    const emptyAssets = document.createElement('div');
    emptyAssets.className = 'assets-empty';
    emptyAssets.textContent = 'Chưa có ảnh tham chiếu vì lượt chạy hiện tại chưa có Shot.';
    dom.assetsStrip.appendChild(emptyAssets);
    dom.takesStripBar.innerHTML = '';
    dom.activeTakeDetail.innerHTML = '';
    dom.shotTakesSection.classList.add('hidden');
    return;
  }

  if (dom.toggleArmBtn) dom.toggleArmBtn.disabled = false;

  // Active shot header + Google Flow Mode badge
  const modeMeta = getFlowModeMeta(shot, run);
  dom.shotCodeTitle.textContent = shot.shotCode;
  dom.flowModeBadge.textContent = modeMeta.label;
  dom.flowModeBadge.className = modeMeta.badgeClass;
  dom.shotStatusBadge.textContent = SHOT_STATUS_LABELS[shot.status] || shot.status;
  dom.shotStatusBadge.className =
    shot.status === 'approved'
      ? 'badge badge-success'
      : shot.status === 'qa_review'
        ? 'badge badge-orange'
        : shot.status === 'rejected'
          ? 'badge badge-danger'
          : 'badge badge-neutral';

  // Technical metadata chips + Ref Cap indicator
  const refCapInfo = getModelRefCapInfo(shot, run);
  const startFrameInfo = resolveStartFrameInfo(run, shot);

  dom.shotMetaChips.innerHTML = '';
  const credits = estimateFlowCredits(shot, run);
  const cameraLabel = CAMERA_LABELS[shot.cameraMovement] || shot.cameraMovement || 'Dolly In';
  const refChipCls =
    refCapInfo.severity === 'error'
      ? 'meta-chip danger-chip'
      : refCapInfo.severity === 'warn'
        ? 'meta-chip warn-chip'
        : 'meta-chip';

  const chips = [
    { text: `Tỷ lệ ${shot.aspectRatio || '9:16'}`, cls: 'meta-chip' },
    { text: `${shot.durationSec || 6}s`, cls: 'meta-chip' },
    { text: shot.resolution || '720p', cls: 'meta-chip' },
    { text: `~${credits} Flow Credits`, cls: 'meta-chip credits-chip' },
    { text: `Refs: ${refCapInfo.refCount}/${refCapInfo.effectiveCap} (${refCapInfo.isOmni ? 'Omni' : 'Veo'})`, cls: refChipCls },
    { text: `Camera: ${cameraLabel}`, cls: 'meta-chip' },
  ];
  for (const ch of chips) {
    const span = document.createElement('span');
    span.className = ch.cls;
    span.textContent = ch.text;
    dom.shotMetaChips.appendChild(span);
  }

  // Flow Action Recipe & Ref-Cap Guard
  renderFlowRecipeAndRefGuard(run, shot, refCapInfo, startFrameInfo);

  // Armed Auto-Catch + Lock Shot box
  renderArmedBox(run, shot);

  // Compiled Flow Prompt
  const promptText = getCompiledPrompt(shot);
  dom.promptTextBox.textContent = promptText || '(Shot chưa có prompt biên dịch)';
  dom.promptCharCount.textContent = `${promptText.length} ký tự`;

  const neg = shot.promptDna && shot.promptDna.negativePrompt ? shot.promptDna.negativePrompt.trim() : '';
  if (neg) {
    dom.negativePromptBox.textContent = `Tránh (Negative): ${neg}`;
    dom.negativePromptBox.classList.remove('hidden');
  } else {
    dom.negativePromptBox.classList.add('hidden');
  }

  // Visual Continuity Chain: Start Frame / Clean Prev Shot last_frame.png
  renderStartFrameCard(run, shot, startFrameInfo);

  // Visual Bible Ingredients Strip
  renderAssetsStrip(run, shot);

  // Inline Multi-Take Strip (v1, v2, v3) & Vision QA
  renderShotTakes(shot);
}

function renderRecentDownloads() {
  dom.recentDownloadsList.innerHTML = '';
  if (!state.recentDownloads.length) {
    const empty = document.createElement('div');
    empty.className = 'assets-empty';
    empty.textContent = 'Không tìm thấy tệp video (.mp4, .webm, .mov, .gif) hoàn tất gần đây trong Chrome Downloads.';
    dom.recentDownloadsList.appendChild(empty);
    return;
  }

  const run = getSelectedRun();
  const shot = getSelectedShot(run);

  for (const item of state.recentDownloads) {
    const row = document.createElement('div');
    row.className = 'download-item';

    const info = document.createElement('div');
    info.className = 'download-info';

    const name = document.createElement('div');
    name.className = 'download-name';
    name.textContent = item.basename;
    name.title = item.filename;

    const meta = document.createElement('div');
    meta.className = 'download-meta';

    const sizeSpan = document.createElement('span');
    sizeSpan.textContent = `${formatBytes(item.fileSize)} · ${formatRelativeTime(item.endTime || item.startTime)}`;
    meta.appendChild(sizeSpan);

    if (item.flowRelevant) {
      const badge = document.createElement('span');
      badge.className = 'badge badge-orange';
      badge.textContent = 'Google Flow';
      meta.appendChild(badge);
    }
    if (item.alreadyIngested) {
      const badge = document.createElement('span');
      badge.className = 'badge badge-success';
      badge.textContent = 'Đã nạp';
      meta.appendChild(badge);
    }

    info.appendChild(name);
    info.appendChild(meta);

    const attachBtn = document.createElement('button');
    attachBtn.type = 'button';
    attachBtn.className = 'btn btn-secondary btn-sm';
    attachBtn.textContent = shot ? `Gắn vào ${shot.shotCode}` : 'Chưa có Shot';
    attachBtn.disabled = !run || !shot;
    attachBtn.addEventListener('click', () => handleManualCatchDownload(item, attachBtn));

    row.appendChild(info);
    row.appendChild(attachBtn);
    dom.recentDownloadsList.appendChild(row);
  }
}

// ---------------------------------------------------------------------------
// User Actions
// ---------------------------------------------------------------------------

async function refreshFlowTabStatus() {
  const res = await sendBgMessage({ type: 'GET_ACTIVE_FLOW_TAB' });
  if (res && res.ok) {
    state.activeTabUrl = res.activeTabUrl || '';
    state.flowTab = res.flowTab || null;
    renderFlowTabStrip();
  }
}

async function handleOpenOrFocusFlow() {
  await refreshFlowTabStatus();
  if (state.flowTab && state.flowTab.id && !state.flowTab.isActive) {
    try {
      await chrome.tabs.update(state.flowTab.id, { active: true });
      await refreshFlowTabStatus();
      return;
    } catch {
      // Fallback to creating a new tab
    }
  }
  await chrome.tabs.create({ url: 'https://flow.google/' });
  setTimeout(refreshFlowTabStatus, 600);
}

async function handleToggleArm() {
  const run = getSelectedRun();
  const shot = getSelectedShot(run);
  if (!run || !shot) return;

  const currentlyArmedThis = isArmedOnShot(run, shot);

  const payload = currentlyArmedThis
    ? {
        armed: false,
        runId: run.runId,
        nodeId: run.nodeId,
        episodeTitle: run.episodeTitle,
        lockShot: state.lockShot,
      }
    : {
        armed: true,
        runId: run.runId,
        nodeId: run.nodeId,
        shotId: shot.id,
        shotCode: shot.shotCode,
        episodeTitle: run.episodeTitle || null,
        lockShot: state.lockShot,
      };

  const res = await sendBgMessage({ type: 'SET_ARMED_STATE', payload });
  if (res && res.ok && res.armedState) {
    state.armedState = res.armedState;
    if (typeof res.lockShot === 'boolean') state.lockShot = res.lockShot;
    renderWorkbench();
    sendHeartbeat().catch(() => {});
    if (res.armedState.armed) {
      showToast(
        state.lockShot
          ? `Đã bật Auto-Catch (Khóa A/B) cho ${shot.shotCode} (30 phút).`
          : `Đã bật Auto-Catch cho ${shot.shotCode} (hiệu lực 30 phút).`,
        'success',
      );
    } else {
      showToast('Đã tắt Auto-Catch.', 'default');
    }
  }
}

async function handleToggleLockShot() {
  const nextLock = Boolean(dom.lockShotToggle.checked);
  const res = await sendBgMessage({ type: 'SET_LOCK_SHOT', lockShot: nextLock });
  if (res && res.ok) {
    state.lockShot = Boolean(res.lockShot);
    if (res.armedState) state.armedState = res.armedState;
    renderWorkbench();
    showToast(
      state.lockShot
        ? '🔒 Đã bật Khóa Shot — Auto-Catch sẽ giữ nguyên shot để nạp nhiều Take A/B.'
        : 'Đã tắt Khóa Shot — Auto-Catch sẽ tự chuyển sang shot kế tiếp.',
      state.lockShot ? 'warn' : 'default',
    );
  }
}

async function copyPromptWithFallbackToast(promptText, extraHint = '') {
  try {
    await navigator.clipboard.writeText(promptText);
    showToast(
      `Đã copy prompt — bấm Ctrl+V vào ô nhập của Google Flow${extraHint}`,
      'warn',
      4500,
    );
  } catch {
    showToast('Không thể tự động copy prompt. Hãy bôi đen khung prompt ở trên để sao chép.', 'error');
  }
}

async function handleFillPromptIntoFlow() {
  const run = getSelectedRun();
  const shot = getSelectedShot(run);
  const promptText = getCompiledPrompt(shot);
  if (!promptText) {
    showToast('Shot này chưa có nội dung prompt để điền.', 'warn');
    return;
  }

  await refreshFlowTabStatus();

  if (!state.flowTab || !state.flowTab.id) {
    await copyPromptWithFallbackToast(promptText, ' (hãy mở flow.google trước)');
    return;
  }

  dom.fillPromptBtn.disabled = true;
  try {
    if (!state.flowTab.isActive) {
      await chrome.tabs.update(state.flowTab.id, { active: true }).catch(() => {});
    }

    const fillResult = await new Promise((resolve) => {
      chrome.tabs.sendMessage(
        state.flowTab.id,
        { type: 'FILL_FLOW_PROMPT', promptText },
        (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, reason: 'content_script_unavailable', detail: chrome.runtime.lastError.message });
            return;
          }
          resolve(response || { ok: false, reason: 'no_response' });
        },
      );
    });

    if (fillResult && fillResult.ok) {
      showToast('Đã điền prompt vào Google Flow! Kiểm tra lại rồi bấm Tạo (Generate).', 'success');
    } else {
      const hint =
        fillResult && fillResult.reason === 'content_script_unavailable'
          ? ' (hoặc tải lại tab Flow 1 lần)'
          : '';
      await copyPromptWithFallbackToast(promptText, hint);
    }
  } finally {
    dom.fillPromptBtn.disabled = false;
  }
}

async function selectWinnerTake(take, buttonEl = null) {
  const takeId = typeof take === 'string' ? take : take && take.id;
  if (!takeId) return;
  if (buttonEl) buttonEl.disabled = true;
  try {
    const encoded = encodeURIComponent(takeId);
    const res = await apiRequestWithFallbacks(
      [
        `/api/bridge/extension/takes/${encoded}/select`,
        `/api/bridge/takes/${encoded}/select`,
        `/api/bridge/extension/takes/${encoded}/approve`,
      ],
      { method: 'POST' },
    );
    if (res.ok) {
      const num = typeof take === 'object' && take && take.takeNumber ? ` v${take.takeNumber}` : '';
      showToast(`Đã chọn Take${num} làm Winner!`, 'success');
      await fetchQueue();
    } else {
      showToast((res.data && res.data.error) || `Chọn Winner thất bại (HTTP ${res.status}).`, 'error');
    }
  } catch {
    showToast('Không kết nối được tới FlowForge Studio.', 'error');
  } finally {
    if (buttonEl) buttonEl.disabled = false;
  }
}

async function autoTrimTakeWarp(take, audit, buttonEl = null) {
  if (!take || !take.id) return;
  const origLabel = buttonEl ? buttonEl.textContent : '';
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = 'Đang cắt...';
  }
  try {
    const encoded = encodeURIComponent(take.id);
    const bounds = computeSafeWarpTrimBounds(take, audit);
    const res = await apiRequestWithFallbacks(
      [
        `/api/bridge/extension/takes/${encoded}/trim`,
        `/api/bridge/takes/${encoded}/trim`,
      ],
      {
        method: 'PATCH',
        body: JSON.stringify({
          trimStartSec: bounds.trimStartSec,
          trimEndSec: bounds.trimEndSec,
          autoWarpTrim: true,
        }),
      },
    );

    if (res.ok) {
      if (take.lastFrameUrl) {
        invalidateImageCacheUrl(take.lastFrameUrl);
      } else {
        clearImageCache();
      }
      showToast(
        `Đã cắt đầu/đuôi lỗi AI (${bounds.trimStartSec}s–${bounds.trimEndSec}s) & trích xuất lại last_frame.png sạch!`,
        'success',
        4000,
      );
      await fetchQueue();
    } else {
      showToast(
        (res.data && res.data.error) || `Cắt đầu/đuôi lỗi AI thất bại (HTTP ${res.status}).`,
        'error',
      );
    }
  } catch {
    showToast('Không kết nối được tới FlowForge Studio.', 'error');
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = origLabel || '✂ Cắt đầu/đuôi lỗi AI';
    }
  }
}

async function applyRetakeFix(take, shot, audit, buttonEl = null) {
  if (!take || !take.id) return;
  const origLabel = buttonEl ? buttonEl.textContent : '';
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = 'Đang áp dụng...';
  }
  try {
    const encoded = encodeURIComponent(take.id);
    const patchedPrompt =
      (audit && typeof audit.retakeFixPrompt === 'string' && audit.retakeFixPrompt.trim()) ||
      getCompiledPrompt(shot);
    const negativePromptAdditions =
      audit && Array.isArray(audit.negativePromptAdditions) ? audit.negativePromptAdditions : [];
    const reason =
      (audit && typeof audit.recommendation === 'string' && audit.recommendation.trim()) ||
      (audit && Array.isArray(audit.defects) && audit.defects[0] && audit.defects[0].description) ||
      'Áp dụng Vision QA Retake Fix từ Side Panel';

    const res = await apiRequestWithFallbacks(
      [
        `/api/bridge/extension/takes/${encoded}/apply-retake`,
        `/api/bridge/takes/${encoded}/apply-retake`,
      ],
      {
        method: 'POST',
        body: JSON.stringify({
          patchedPrompt,
          negativePromptAdditions,
          reason,
        }),
      },
    );

    if (res.ok) {
      showToast(
        `Đã áp dụng Retake Fix cho ${shot ? shot.shotCode : 'Shot'} — Prompt mới đã sẵn sàng để điền vào Google Flow!`,
        'success',
        4500,
      );
      await fetchQueue();
      if (dom.promptTextBox && typeof dom.promptTextBox.scrollIntoView === 'function') {
        dom.promptTextBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    } else {
      showToast(
        (res.data && res.data.error) || `Áp dụng Retake Fix thất bại (HTTP ${res.status}).`,
        'error',
      );
    }
  } catch {
    showToast('Không kết nối được tới FlowForge Studio.', 'error');
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = origLabel || '🔄 Áp dụng Retake Fix';
    }
  }
}

async function handleUndoCaughtTake() {
  const caught = state.lastCaughtTake;
  const takeId = caught && caught.take && caught.take.id;
  if (!takeId) return;

  const downloadIdToClear = caught.downloadId;
  dom.undoCaughtBtn.disabled = true;
  try {
    const res = await apiRequest(`/api/bridge/extension/takes/${encodeURIComponent(takeId)}/undo-ingest`, {
      method: 'POST',
    });
    if (res.ok) {
      if (typeof downloadIdToClear === 'number') {
        await sendBgMessage({
          type: 'CLEAR_INGESTED_DOWNLOAD',
          downloadId: downloadIdToClear,
        });
      }
      await sendBgMessage({ type: 'CLEAR_LAST_CAUGHT' });
      state.lastCaughtTake = null;
      dom.reassignRow.classList.add('hidden');
      showToast('Đã hoàn tác Take vừa nạp — tệp tải xuống có thể bắt/gắn lại sạch sẽ.', 'default');
      renderWorkbench();
      await fetchQueue();
      if (state.recentDrawerOpen) {
        await loadRecentDownloads();
      }
    } else {
      showToast((res.data && res.data.error) || `Hoàn tác thất bại (HTTP ${res.status}).`, 'error');
    }
  } catch {
    showToast('Không kết nối được tới FlowForge Studio.', 'error');
  } finally {
    dom.undoCaughtBtn.disabled = false;
  }
}

async function handleReassignCaughtTake() {
  const caught = state.lastCaughtTake;
  const takeId = caught && caught.take && caught.take.id;
  const targetShotId = dom.reassignShotSelect.value;
  if (!takeId || !targetShotId) return;

  dom.confirmReassignBtn.disabled = true;
  try {
    const res = await apiRequest(`/api/bridge/extension/takes/${encodeURIComponent(takeId)}/reassign`, {
      method: 'POST',
      body: JSON.stringify({ targetShotId }),
    });
    if (res.ok) {
      const targetCode = (res.data && res.data.targetShotCode) || targetShotId;
      state.lastCaughtTake = {
        ...caught,
        shotId: targetShotId,
        shotCode: targetCode,
        take: (res.data && res.data.take) || caught.take,
      };
      await chrome.storage.local.set({ lastCaughtTake: state.lastCaughtTake });
      dom.reassignRow.classList.add('hidden');
      showToast(`Đã chuyển Take sang shot ${targetCode}!`, 'success');
      await fetchQueue();
      renderCaughtTakeCard();
    } else {
      showToast((res.data && res.data.error) || `Đổi shot thất bại (HTTP ${res.status}).`, 'error');
    }
  } catch {
    showToast('Không kết nối được tới FlowForge Studio.', 'error');
  } finally {
    dom.confirmReassignBtn.disabled = false;
  }
}

async function resumeRunById(runId, nodeIdOverride = null) {
  const run =
    state.queue.find(
      (r) => r.runId === runId && (!nodeIdOverride || r.nodeId === nodeIdOverride),
    ) ||
    state.queue.find((r) => r.runId === runId) ||
    getSelectedRun();
  const targetRunId = runId || (run && run.runId);
  const targetNodeId = nodeIdOverride || (run && run.nodeId);
  if (!targetRunId || !targetNodeId) {
    showToast('Không xác định được Run hoặc Node đang tạm dừng để tiếp tục.', 'warn');
    return;
  }

  try {
    const res = await apiRequest(`/api/bridge/extension/runs/${encodeURIComponent(targetRunId)}/resume`, {
      method: 'POST',
      body: JSON.stringify({
        nodeId: targetNodeId,
        decision: 'approved',
        reviewer: 'FlowForge Companion',
        notes: 'Tiếp tục DAG từ Chrome Side Panel',
        checkedItems: [],
      }),
    });
    if (res.ok) {
      if (
        state.armedState.armed &&
        state.armedState.runId === targetRunId &&
        (!state.armedState.nodeId || state.armedState.nodeId === targetNodeId)
      ) {
        const disarmRes = await sendBgMessage({
          type: 'SET_ARMED_STATE',
          payload: { armed: false, runId: targetRunId, nodeId: targetNodeId },
        });
        if (disarmRes && disarmRes.ok) state.armedState = disarmRes.armedState;
      }
      if (
        state.lastCaughtTake &&
        state.lastCaughtTake.runId === targetRunId &&
        (!state.lastCaughtTake.nodeId || state.lastCaughtTake.nodeId === targetNodeId)
      ) {
        await sendBgMessage({ type: 'CLEAR_LAST_CAUGHT' });
        state.lastCaughtTake = null;
      }
      showToast('Đã tiếp tục luồng DAG thành công!', 'success');
      await fetchQueue();
    } else {
      showToast((res.data && res.data.error) || `Tiếp tục DAG thất bại (HTTP ${res.status}).`, 'error');
    }
  } catch {
    showToast('Không kết nối được tới FlowForge Studio.', 'error');
  }
}

async function loadRecentDownloads() {
  const res = await sendBgMessage({ type: 'GET_RECENT_DOWNLOADS' });
  if (res && res.ok && Array.isArray(res.downloads)) {
    state.recentDownloads = res.downloads;
  } else {
    state.recentDownloads = [];
  }
  renderRecentDownloads();
}

async function handleManualCatchDownload(downloadItem, buttonEl) {
  const run = getSelectedRun();
  const shot = getSelectedShot(run);
  if (!run || !shot) {
    showToast('Hãy chọn một Shot đang chờ trước khi gắn tệp.', 'warn');
    return;
  }

  buttonEl.disabled = true;
  buttonEl.textContent = 'Đang nạp...';
  try {
    const res = await sendBgMessage({
      type: 'MANUAL_CATCH_DOWNLOAD',
      payload: {
        downloadId: downloadItem.id,
        runId: run.runId,
        nodeId: run.nodeId,
        shotId: shot.id,
        shotCode: shot.shotCode,
        episodeTitle: run.episodeTitle || null,
      },
    });

    if (res && res.ok) {
      state.lastCaughtTake = res.data;
      state.lastCatchError = null;
      if (res.armedState) state.armedState = res.armedState;
      if (res.data && res.data.take && res.data.take.id) {
        state.selectedTakeByShot.set(shot.id, res.data.take.id);
      }
      showToast(`Đã gắn ${downloadItem.basename} vào ${shot.shotCode}!`, 'success');
      await fetchQueue();
      await loadRecentDownloads();
      renderWorkbench();
    } else {
      if (res && res.code === 'PATH_OUTSIDE_ALLOWLIST') {
        state.lastCatchError = {
          code: 'PATH_OUTSIDE_ALLOWLIST',
          message: res.error,
          fileName: downloadItem.basename,
          filePath: downloadItem.filename,
        };
        renderCatchErrorCard();
      }
      showToast((res && res.error) || 'Không thể gắn tệp vào Shot.', 'error', 4500);
    }
  } finally {
    buttonEl.disabled = false;
    buttonEl.textContent = shot ? `Gắn vào ${shot.shotCode}` : 'Gắn';
  }
}

async function handlePairingSubmit(event) {
  event.preventDefault();
  dom.pairingError.classList.add('hidden');

  const urlCheck = normalizeLoopbackUrl(dom.serverUrlInput.value);
  if (!urlCheck.ok) {
    dom.pairingError.textContent = urlCheck.error;
    dom.pairingError.classList.remove('hidden');
    return;
  }

  const token = dom.extTokenInput.value.trim();
  if (!/^[a-fA-F0-9]{64}$/.test(token)) {
    dom.pairingError.textContent =
      'Pairing Token phải là đúng 64 ký tự hex (sao chép nguyên chuỗi từ FlowForge /settings).';
    dom.pairingError.classList.remove('hidden');
    return;
  }

  dom.connectBtn.disabled = true;
  dom.connectBtn.textContent = 'Đang kiểm tra Heartbeat...';

  try {
    const res = await sendHeartbeat({ serverUrl: urlCheck.url, extToken: token });
    if (!res.ok) {
      const serverErr = (res.data && (res.data.error || res.data.message)) || '';
      if (res.status === 401 || res.status === 403) {
        dom.pairingError.textContent =
          serverErr ||
          'Token bị từ chối hoặc một Extension ID khác đã được ghim. Hãy bấm Rotate / Unpair trong FlowForge /settings.';
      } else {
        dom.pairingError.textContent = serverErr || `Lỗi kết nối (HTTP ${res.status}).`;
      }
      dom.pairingError.classList.remove('hidden');
      return;
    }

    state.serverUrl = urlCheck.url;
    state.extToken = token;
    state.paired = true;
    state.showingSettings = false;

    await chrome.storage.local.set({
      [STORAGE_KEYS.SERVER_URL]: state.serverUrl,
      [STORAGE_KEYS.EXT_TOKEN]: state.extToken,
    });

    setConnectionStatus('connected');
    renderWorkbench();
    startLiveSync();
    showToast('Đã ghép nối thành công với FlowForge Studio!', 'success');
  } catch {
    dom.pairingError.textContent = `Không thể kết nối tới ${urlCheck.url}. Hãy chắc chắn FlowForge Studio đang chạy.`;
    dom.pairingError.classList.remove('hidden');
  } finally {
    dom.connectBtn.disabled = false;
    dom.connectBtn.textContent = 'Kết nối & Kiểm tra Heartbeat';
  }
}

async function handleDisconnect() {
  stopLiveSync();
  clearImageCache();
  await sendBgMessage({ type: 'SET_ARMED_STATE', payload: { armed: false } });
  await chrome.storage.local.remove([STORAGE_KEYS.EXT_TOKEN]);

  state.extToken = '';
  state.paired = false;
  state.showingSettings = true;
  state.queue = [];
  state.selectedRunKey = null;
  state.selectedShotId = null;
  state.selectedTakeByShot.clear();
  state.armedState = {
    armed: false,
    runId: null,
    nodeId: null,
    shotId: null,
    shotCode: null,
    episodeTitle: null,
    lockShot: state.lockShot,
    armedAt: null,
    armedExpiresAt: null,
  };
  dom.extTokenInput.value = '';
  setConnectionStatus('idle');
  renderTopViewMode();
  showToast('Đã ngắt kết nối khỏi FlowForge Studio.', 'default');
}

// ---------------------------------------------------------------------------
// Live Background Event Listener + Timers
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!sender || sender.id !== chrome.runtime.id || sender.tab) return;
  if (!message || typeof message.type !== 'string') return;

  if (message.type === 'TAKE_CAUGHT') {
    const caught = message.payload || null;
    state.lastCaughtTake = caught;
    state.lastCatchError = null;
    if (caught && caught.shotId && caught.take && caught.take.id) {
      state.selectedTakeByShot.set(caught.shotId, caught.take.id);
    }
    if (message.armedState) {
      state.armedState = message.armedState;
      if (typeof message.armedState.lockShot === 'boolean') {
        state.lockShot = message.armedState.lockShot;
      }
      if (message.armedState.armed && message.armedState.shotId) {
        state.selectedShotId = message.armedState.shotId;
      }
    }
    sendBgMessage({ type: 'CLEAR_BADGE' });
    renderWorkbench();
    fetchQueue();
    if (state.recentDrawerOpen) loadRecentDownloads();
    showToast(
      caught && caught.shotLocked
        ? `🔒 Đã bắt Take cho ${caught.shotCode || 'Shot'} (giữ nguyên Shot để nạp nhiều Take A/B)!`
        : `Đã bắt tự động video cho ${(caught && caught.shotCode) || 'Shot'}!`,
      'success',
    );
  } else if (message.type === 'AUTO_INGEST_ERROR') {
    state.lastCatchError = message.payload || null;
    renderCatchErrorCard();
    showToast('Không thể tự động nạp video — xem hướng dẫn phía trên.', 'warn', 4500);
  } else if (message.type === 'ARMED_STATE_EXPIRED') {
    if (message.armedState) state.armedState = message.armedState;
    renderWorkbench();
    showToast('Auto-Catch đã tự tắt sau 30 phút.', 'default');
  }
});

function startLocalTimers() {
  state.countdownTimer = setInterval(() => {
    if (!state.armedState.armed) return;
    const expMs = toEpochMs(state.armedState.armedExpiresAt);
    const remaining = expMs - Date.now();
    if (remaining <= 0) {
      state.armedState = { ...state.armedState, armed: false, armedAt: null, armedExpiresAt: null };
      sendBgMessage({ type: 'SET_ARMED_STATE', payload: { armed: false } });
      renderWorkbench();
      showToast('Auto-Catch đã hết hạn 30 phút và tự tắt.', 'default');
      return;
    }
    if (!dom.armCountdown.classList.contains('hidden')) {
      dom.armCountdown.textContent = formatCountdown(remaining);
    }
  }, 1000);

  state.tabPollTimer = setInterval(() => {
    refreshFlowTabStatus();
  }, 4000);
}

// ---------------------------------------------------------------------------
// Wire DOM Events & Bootstrap
// ---------------------------------------------------------------------------

function wireEvents() {
  dom.refreshBtn.addEventListener('click', () => {
    clearImageCache();
    fetchQueue();
    refreshFlowTabStatus();
    if (state.recentDrawerOpen) loadRecentDownloads();
    showToast('Đã làm mới hàng đợi.', 'default', 1800);
  });

  dom.settingsBtn.addEventListener('click', () => {
    if (!state.paired) return;
    state.showingSettings = !state.showingSettings;
    dom.serverUrlInput.value = state.serverUrl;
    dom.extTokenInput.value = state.extToken;
    dom.pairingError.classList.add('hidden');
    renderTopViewMode();
  });

  dom.backToWorkbenchBtn.addEventListener('click', () => {
    state.showingSettings = false;
    renderTopViewMode();
  });

  dom.disconnectBtn.addEventListener('click', handleDisconnect);
  dom.pairingForm.addEventListener('submit', handlePairingSubmit);

  dom.toggleTokenVisBtn.addEventListener('click', () => {
    const isPassword = dom.extTokenInput.type === 'password';
    dom.extTokenInput.type = isPassword ? 'text' : 'password';
    dom.toggleTokenVisBtn.textContent = isPassword ? 'Ẩn' : 'Hiện';
  });

  dom.openFlowBtn.addEventListener('click', handleOpenOrFocusFlow);

  dom.openStudioSettingsBtn.addEventListener('click', () => {
    const check = normalizeLoopbackUrl(dom.serverUrlInput.value);
    const base = check.ok ? check.url : DEFAULT_SERVER_URL;
    chrome.tabs.create({ url: `${base}/settings` });
  });

  dom.openStudioBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: `${state.serverUrl}/studio` });
  });

  dom.retryQueueBtn.addEventListener('click', fetchQueue);

  dom.dismissErrorBtn.addEventListener('click', async () => {
    state.lastCatchError = null;
    await sendBgMessage({ type: 'CLEAR_BADGE', clearError: true });
    renderCatchErrorCard();
  });

  dom.openAllowlistSettingsBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: `${state.serverUrl}/settings` });
  });

  dom.openRecentFromErrorBtn.addEventListener('click', () => {
    if (!state.recentDrawerOpen) {
      dom.toggleRecentDrawerBtn.click();
    } else {
      loadRecentDownloads();
    }
  });

  dom.dismissCaughtBtn.addEventListener('click', async () => {
    state.lastCaughtTake = null;
    dom.reassignRow.classList.add('hidden');
    await sendBgMessage({ type: 'CLEAR_LAST_CAUGHT' });
    renderCaughtTakeCard();
  });

  dom.copyCaughtFrameBtn.addEventListener('click', () => {
    const url =
      (state.lastCaughtTake && state.lastCaughtTake.lastFrameUrl) ||
      (state.lastCaughtTake && state.lastCaughtTake.take && state.lastCaughtTake.take.lastFrameUrl);
    if (url) copyArtifactImageAsPng(url, 'Last Frame');
  });

  dom.saveCaughtFrameBtn.addEventListener('click', () => {
    const caught = state.lastCaughtTake;
    const url =
      (caught && caught.lastFrameUrl) ||
      (caught && caught.take && caught.take.lastFrameUrl);
    if (url) {
      downloadArtifactAsPng(
        url,
        `FlowForge_${sanitizeFileSlug((caught && caught.shotCode) || 'shot', 'shot')}_last_frame.png`,
        'Last Frame',
      );
    }
  });

  dom.approveCaughtBtn.addEventListener('click', async () => {
    const take = state.lastCaughtTake && state.lastCaughtTake.take;
    if (take && take.id) await selectWinnerTake(take, dom.approveCaughtBtn);
  });

  dom.resumeCaughtBtn.addEventListener('click', async () => {
    if (!state.lastCaughtTake) return;
    await resumeRunById(state.lastCaughtTake.runId, state.lastCaughtTake.nodeId);
  });

  dom.toggleReassignBtn.addEventListener('click', () => {
    dom.reassignRow.classList.toggle('hidden');
  });

  dom.confirmReassignBtn.addEventListener('click', handleReassignCaughtTake);
  dom.undoCaughtBtn.addEventListener('click', handleUndoCaughtTake);

  dom.runSelect.addEventListener('change', () => {
    state.selectedRunKey = dom.runSelect.value;
    const run = getSelectedRun();
    if (run && Array.isArray(run.shots) && run.shots.length) {
      const firstUnapproved = run.shots.find((s) => s.status !== 'approved');
      state.selectedShotId = (firstUnapproved || run.shots[0]).id;
    } else {
      state.selectedShotId = null;
    }
    renderWorkbench();
    if (state.recentDrawerOpen) renderRecentDownloads();
  });

  dom.resumeRunBtn.addEventListener('click', () => {
    const run = getSelectedRun();
    if (run) resumeRunById(run.runId, run.nodeId);
  });

  dom.toggleArmBtn.addEventListener('click', handleToggleArm);
  dom.lockShotToggle.addEventListener('change', handleToggleLockShot);

  dom.copyPromptMiniBtn.addEventListener('click', async () => {
    const shot = getSelectedShot();
    const promptText = getCompiledPrompt(shot);
    await copyTextWithToast(promptText, 'prompt');
  });

  dom.fillPromptBtn.addEventListener('click', handleFillPromptIntoFlow);

  dom.toggleRecentDrawerBtn.addEventListener('click', () => {
    state.recentDrawerOpen = !state.recentDrawerOpen;
    dom.recentDownloadsBody.classList.toggle('hidden', !state.recentDrawerOpen);
    dom.toggleRecentDrawerBtn.setAttribute('aria-expanded', String(state.recentDrawerOpen));
    dom.recentDrawerChevron.textContent = state.recentDrawerOpen ? '▾' : '▸';
    if (state.recentDrawerOpen) {
      loadRecentDownloads();
    }
  });

  dom.clearAllIngestedBtn.addEventListener('click', async () => {
    const res = await sendBgMessage({ type: 'CLEAR_ALL_INGESTED_DOWNLOADS' });
    if (res && res.ok) {
      showToast('Đã xóa dấu Đã nạp — bạn có thể bắt/gắn lại tệp video cũ.', 'default');
      await loadRecentDownloads();
    }
  });

  dom.refreshDownloadsBtn.addEventListener('click', loadRecentDownloads);

  window.addEventListener('unload', () => {
    stopLiveSync();
    clearImageCache();
    if (state.countdownTimer) clearInterval(state.countdownTimer);
    if (state.tabPollTimer) clearInterval(state.tabPollTimer);
  });
}

async function init() {
  wireEvents();
  startLocalTimers();

  await sendBgMessage({ type: 'CLEAR_BADGE' });

  const stored = await chrome.storage.local.get([STORAGE_KEYS.SERVER_URL, STORAGE_KEYS.EXT_TOKEN]);
  const urlCheck = normalizeLoopbackUrl(stored[STORAGE_KEYS.SERVER_URL] || DEFAULT_SERVER_URL);
  state.serverUrl = urlCheck.ok ? urlCheck.url : DEFAULT_SERVER_URL;
  state.extToken = typeof stored[STORAGE_KEYS.EXT_TOKEN] === 'string' ? stored[STORAGE_KEYS.EXT_TOKEN].trim() : '';
  state.paired = Boolean(state.extToken);

  dom.serverUrlInput.value = state.serverUrl;
  dom.extTokenInput.value = state.extToken;

  const bgState = await sendBgMessage({ type: 'GET_STATE' });
  if (bgState && bgState.ok) {
    if (bgState.armedState) state.armedState = bgState.armedState;
    state.lockShot =
      typeof bgState.lockShot === 'boolean'
        ? bgState.lockShot
        : Boolean(bgState.armedState && bgState.armedState.lockShot);
    state.lastCaughtTake = bgState.lastCaughtTake || null;
    state.lastCatchError = bgState.lastCatchError || null;
    state.activeTabUrl = bgState.activeTabUrl || '';
    state.flowTab = bgState.flowTab || null;
  }

  renderFlowTabStrip();

  if (state.paired) {
    setConnectionStatus('reconnecting');
    renderWorkbench();
    startLiveSync();
  } else {
    setConnectionStatus('idle');
    renderTopViewMode();
  }
}

init();
