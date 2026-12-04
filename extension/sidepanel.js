// FlowForge Companion — Side Panel Controller
// Owns persistent SSE (fetch + ReadableStream with X-FlowForge-Ext-Token header),
// 12s heartbeat, 5s polling fallback, active shot workbench, PNG clipboard copy,
// caught take controls (Approve/Resume/Undo/Reassign), and manual download catch.

const DEFAULT_SERVER_URL = 'http://127.0.0.1:3001';
const HEARTBEAT_INTERVAL_MS = 12_000;
const POLL_FALLBACK_INTERVAL_MS = 5_000;
const SSE_INITIAL_BACKOFF_MS = 2_000;
const SSE_MAX_BACKOFF_MS = 15_000;
const MAX_BLOB_CACHE_SIZE = 40;

const STORAGE_KEYS = {
  SERVER_URL: 'serverUrl',
  EXT_TOKEN: 'extToken',
};

const FLOW_MODE_LABELS = {
  text_to_video: 'Text-to-Video',
  flow_t2v: 'Text-to-Video',
  ingredients_to_video: 'Ingredients',
  flow_ingredients: 'Ingredients',
  first_last_frame: 'Frames / Match-Cut',
  flow_frames_matchcut: 'Frames / Match-Cut',
  extend_video: 'Extend',
  flow_extend_jumpto: 'Extend / Jump To',
  flow_jump_to: 'Jump To',
  flow_insert_remove: 'Insert / Remove',
  flow_scenebuilder: 'Scenebuilder',
  flow_camera_controls: 'Camera Controls',
  flow_relighting: 'Relighting',
  standalone_upscale: 'Upscale',
  center_safe_crop: 'Center-Safe Crop',
  flow_pack_wait_inbox: 'Flow Bridge',
  proxy_draft_handoff: 'Proxy Draft',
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
  selectedRunId: null,
  selectedShotId: null,

  armedState: {
    armed: false,
    runId: null,
    nodeId: null,
    shotId: null,
    shotCode: null,
    episodeTitle: null,
    armedAt: null,
    armedExpiresAt: null,
  },
  lastCaughtTake: null,
  lastCatchError: null,

  activeTabUrl: '',
  flowTab: null,

  recentDrawerOpen: false,
  recentDownloads: [],

  // Cache artifact image blobs + object URLs: url -> { blob, objectUrl }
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
  copyCaughtFrameBtn: document.getElementById('copyCaughtFrameBtn'),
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
  shotPillsContainer: document.getElementById('shotPillsContainer'),

  shotCodeTitle: document.getElementById('shotCodeTitle'),
  flowModeBadge: document.getElementById('flowModeBadge'),
  shotStatusBadge: document.getElementById('shotStatusBadge'),
  shotMetaChips: document.getElementById('shotMetaChips'),

  armBox: document.getElementById('armBox'),
  armStatusTitle: document.getElementById('armStatusTitle'),
  armCountdown: document.getElementById('armCountdown'),
  armStatusDesc: document.getElementById('armStatusDesc'),
  toggleArmBtn: document.getElementById('toggleArmBtn'),

  promptCharCount: document.getElementById('promptCharCount'),
  copyPromptMiniBtn: document.getElementById('copyPromptMiniBtn'),
  promptTextBox: document.getElementById('promptTextBox'),
  negativePromptBox: document.getElementById('negativePromptBox'),
  fillPromptBtn: document.getElementById('fillPromptBtn'),

  assetsCountLabel: document.getElementById('assetsCountLabel'),
  assetsStrip: document.getElementById('assetsStrip'),

  shotTakesSection: document.getElementById('shotTakesSection'),
  shotTakesCount: document.getElementById('shotTakesCount'),
  shotTakesList: document.getElementById('shotTakesList'),

  toggleRecentDrawerBtn: document.getElementById('toggleRecentDrawerBtn'),
  recentDrawerChevron: document.getElementById('recentDrawerChevron'),
  recentDownloadsBody: document.getElementById('recentDownloadsBody'),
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

function getFlowModeDisplay(shot, run) {
  const modeKey = (shot && shot.operationMode) || (run && run.flowMode) || 'ingredients_to_video';
  return FLOW_MODE_LABELS[modeKey] || modeKey;
}

function resolveArtifactUrl(relOrAbsUrl) {
  if (typeof relOrAbsUrl !== 'string' || !relOrAbsUrl.trim()) return null;
  const trimmed = relOrAbsUrl.trim();
  if (trimmed.startsWith('/api/artifacts/')) {
    return `${state.serverUrl}${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    const serverOrigin = new URL(state.serverUrl).origin;
    if (parsed.origin === serverOrigin && parsed.pathname.startsWith('/api/artifacts/')) {
      return parsed.toString();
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

async function sendHeartbeat(overrideAuth = null) {
  const manifest = chrome.runtime.getManifest();
  const payload = {
    extensionVersion: manifest.version || '1.0.0',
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

  // Immediate initial fetch + heartbeat
  fetchQueue();
  sendHeartbeat().catch(() => {});

  // Start SSE stream over fetch() + ReadableStream (token strictly in HTTP header)
  connectSseStream();

  // 12-second heartbeat loop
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

  // 5-second polling fallback whenever SSE is disconnected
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

      // Normalize CRLF -> LF and split complete SSE frames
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
// Authenticated Image Fetch + PNG Clipboard Copy
// ---------------------------------------------------------------------------

async function fetchAuthenticatedImage(artifactUrl) {
  const fullUrl = resolveArtifactUrl(artifactUrl);
  if (!fullUrl) return null;

  const cached = state.imageCache.get(fullUrl);
  if (cached) return cached;

  try {
    const res = await fetch(fullUrl, {
      method: 'GET',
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

function clearImageCache() {
  for (const entry of state.imageCache.values()) {
    if (entry && entry.objectUrl) {
      URL.revokeObjectURL(entry.objectUrl);
    }
  }
  state.imageCache.clear();
}

// ---------------------------------------------------------------------------
// Queue Selection & Rendering
// ---------------------------------------------------------------------------

function getSelectedRun() {
  if (!state.queue.length) return null;
  return state.queue.find((r) => r.runId === state.selectedRunId) || state.queue[0];
}

function getSelectedShot(run) {
  const targetRun = run || getSelectedRun();
  if (!targetRun || !Array.isArray(targetRun.shots) || !targetRun.shots.length) return null;
  return targetRun.shots.find((s) => s.id === state.selectedShotId) || targetRun.shots[0];
}

function applyQueueSnapshot(queue) {
  state.queue = Array.isArray(queue) ? queue : [];

  if (!state.queue.length) {
    state.selectedRunId = null;
    state.selectedShotId = null;
    renderWorkbench();
    return;
  }

  // Prefer armed run/shot if currently valid and no explicit selection yet
  if (!state.selectedRunId || !state.queue.some((r) => r.runId === state.selectedRunId)) {
    const armedRun =
      state.armedState.armed && state.armedState.runId
        ? state.queue.find((r) => r.runId === state.armedState.runId)
        : null;
    state.selectedRunId = armedRun ? armedRun.runId : state.queue[0].runId;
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
  dom.caughtShotLabel.textContent = caught.shotCode || 'Shot';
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

  if (caught.nextShot && caught.nextShot.shotCode) {
    dom.caughtNextNotice.textContent = `Đã tự động bật Auto-Catch cho Shot tiếp theo: ${caught.nextShot.shotCode}`;
    dom.caughtNextNotice.classList.remove('hidden');
  } else {
    dom.caughtNextNotice.classList.add('hidden');
  }

  // Load last_frame.png preview safely via authenticated fetch
  const lastFrameUrl = caught.lastFrameUrl || (caught.take && caught.take.lastFrameUrl) || null;
  dom.caughtLastFrameImg.classList.add('hidden');
  dom.copyCaughtFrameBtn.classList.add('hidden');
  dom.caughtThumbFallback.classList.remove('hidden');
  dom.caughtThumbFallback.textContent = lastFrameUrl ? 'Đang tải frame...' : 'Chưa có frame';

  if (lastFrameUrl) {
    fetchAuthenticatedImage(lastFrameUrl).then((entry) => {
      // Ensure card still renders the same caught take
      if (!state.lastCaughtTake || state.lastCaughtTake.take?.id !== caught.take?.id) return;
      if (entry && entry.objectUrl) {
        dom.caughtLastFrameImg.src = entry.objectUrl;
        dom.caughtLastFrameImg.classList.remove('hidden');
        dom.caughtThumbFallback.classList.add('hidden');
        dom.copyCaughtFrameBtn.classList.remove('hidden');
      } else {
        dom.caughtThumbFallback.textContent = 'Không tải được frame';
      }
    });
  }

  // Populate reassign shot dropdown from matching run (or active run), preserving current selection
  const runForTake =
    state.queue.find((r) => r.runId === caught.runId) || getSelectedRun();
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
  const isArmedOnThisShot = Boolean(
    isArmedValid && run && shot && armed.runId === run.runId && armed.shotId === shot.id,
  );

  dom.armBox.classList.toggle('arm-on', isArmedOnThisShot);
  dom.armBox.classList.toggle('arm-off', !isArmedOnThisShot);

  if (isArmedOnThisShot) {
    dom.armStatusTitle.textContent = `ĐANG BẬT AUTO-CATCH · ${shot.shotCode}`;
    dom.armCountdown.textContent = formatCountdown(expMs - now);
    dom.armCountdown.classList.remove('hidden');
    dom.armStatusDesc.textContent =
      'Tải video từ Google Flow xuống — Extension sẽ tự động bắt, trích xuất last_frame.png và chuyển sang shot kế tiếp.';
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
}

function collectReferenceImages(run, shot) {
  const items = [];
  const seenUrls = new Set();

  const pushItem = (kindLabel, name, rawUrl) => {
    const resolved = resolveArtifactUrl(rawUrl);
    if (!resolved || seenUrls.has(resolved)) return;
    seenUrls.add(resolved);
    items.push({ kindLabel, name, url: resolved });
  };

  // 1. Previous shot's last_frame.png (server-provided OR derived from queue shots)
  if (shot.previousLastFrameUrl) {
    pushItem('Last Frame trước', 'Start Frame (Shot trước)', shot.previousLastFrameUrl);
  } else if (run && Array.isArray(run.shots)) {
    const idx = run.shots.findIndex((s) => s.id === shot.id);
    if (idx > 0) {
      const prevShot = run.shots[idx - 1];
      const takes = Array.isArray(prevShot.takes) ? prevShot.takes : [];
      const chosenTake =
        takes.find((t) => t.id === prevShot.selectedTakeId && t.lastFrameUrl) ||
        [...takes].reverse().find((t) => t.lastFrameUrl);
      if (chosenTake && chosenTake.lastFrameUrl) {
        pushItem('Last Frame trước', `Last Frame ${prevShot.shotCode}`, chosenTake.lastFrameUrl);
      }
    }
  }

  // 2. Explicit start/end frame URLs if present
  if (shot.startFramePath) {
    pushItem('Start Frame', 'Start Frame', shot.startFramePath);
  }
  if (shot.endFramePath) {
    pushItem('End Frame', 'End Frame', shot.endFramePath);
  }

  // 3. Ingredients from BridgeQueueItem.ingredients (prioritizing shot.referenceAssetIds)
  const runIngredients = Array.isArray(run && run.ingredients) ? run.ingredients : [];
  const refIds = new Set(Array.isArray(shot.referenceAssetIds) ? shot.referenceAssetIds : []);
  const orderedIngredients =
    refIds.size > 0
      ? [
          ...runIngredients.filter((ing) => refIds.has(ing.id)),
          ...runIngredients.filter((ing) => !refIds.has(ing.id)),
        ]
      : runIngredients;

  for (const ing of orderedIngredients) {
    if (ing && ing.previewUrl) {
      pushItem(ing.roleTag || ing.assetType || 'Ingredient', ing.name || 'Ingredient', ing.previewUrl);
    }
  }

  return items;
}

function renderAssetsStrip(run, shot) {
  dom.assetsStrip.innerHTML = '';
  const assets = collectReferenceImages(run, shot);
  dom.assetsCountLabel.textContent = `${assets.length} ảnh`;

  if (!assets.length) {
    const empty = document.createElement('div');
    empty.className = 'assets-empty';
    empty.textContent =
      'Chưa có ảnh Ingredients hoặc Last Frame từ shot trước. Khi bắt xong shot trước, last_frame.png sẽ hiện ngay tại đây để bạn Copy PNG 1 chạm.';
    dom.assetsStrip.appendChild(empty);
    return;
  }

  const currentShotId = shot.id;
  for (const asset of assets) {
    const card = document.createElement('div');
    card.className = 'asset-card';

    const thumbBox = document.createElement('div');
    thumbBox.className = 'asset-thumb-box';

    const img = document.createElement('img');
    img.className = 'asset-thumb-img hidden';
    img.alt = asset.name;

    const placeholder = document.createElement('div');
    placeholder.className = 'asset-thumb-placeholder';
    placeholder.textContent = 'Đang tải...';

    const tag = document.createElement('span');
    tag.className = 'asset-kind-tag';
    tag.textContent = asset.kindLabel;

    thumbBox.appendChild(img);
    thumbBox.appendChild(placeholder);
    thumbBox.appendChild(tag);

    const foot = document.createElement('div');
    foot.className = 'asset-card-foot';

    const nameEl = document.createElement('div');
    nameEl.className = 'asset-name';
    nameEl.textContent = asset.name;
    nameEl.title = asset.name;

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-secondary btn-sm btn-full';
    copyBtn.textContent = 'Copy ảnh PNG';
    copyBtn.addEventListener('click', () => {
      copyArtifactImageAsPng(asset.url, asset.name);
    });

    foot.appendChild(nameEl);
    foot.appendChild(copyBtn);

    card.appendChild(thumbBox);
    card.appendChild(foot);
    dom.assetsStrip.appendChild(card);

    fetchAuthenticatedImage(asset.url).then((entry) => {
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

function renderShotTakes(shot) {
  const takes = Array.isArray(shot && shot.takes) ? shot.takes : [];
  if (!takes.length) {
    dom.shotTakesSection.classList.add('hidden');
    return;
  }

  dom.shotTakesSection.classList.remove('hidden');
  dom.shotTakesCount.textContent = `${takes.length} takes`;
  dom.shotTakesList.innerHTML = '';

  for (const take of [...takes].reverse()) {
    const row = document.createElement('div');
    row.className = 'take-row';

    const info = document.createElement('div');
    info.className = 'take-row-info';

    const title = document.createElement('span');
    title.className = 'take-row-title';
    title.textContent = `Take #${take.takeNumber} · ${take.resolution || '720p'} · ${Number(take.durationSec || 0).toFixed(1)}s`;

    const meta = document.createElement('span');
    meta.className = 'take-row-meta';
    meta.textContent =
      take.status === 'approved'
        ? 'Đã duyệt (Selected)'
        : take.status === 'rejected'
          ? 'Đã loại'
          : 'Chờ duyệt QA';

    info.appendChild(title);
    info.appendChild(meta);

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '6px';

    if (take.lastFrameUrl) {
      const copyFrame = document.createElement('button');
      copyFrame.type = 'button';
      copyFrame.className = 'btn btn-ghost btn-sm';
      copyFrame.textContent = 'Copy Frame';
      copyFrame.addEventListener('click', () => {
        copyArtifactImageAsPng(take.lastFrameUrl, `Last Frame Take #${take.takeNumber}`);
      });
      actions.appendChild(copyFrame);
    }

    if (take.status !== 'approved') {
      const approveBtn = document.createElement('button');
      approveBtn.type = 'button';
      approveBtn.className = 'btn btn-primary btn-sm';
      approveBtn.textContent = 'Duyệt';
      approveBtn.addEventListener('click', () => approveTakeById(take.id));
      actions.appendChild(approveBtn);
    }

    row.appendChild(info);
    row.appendChild(actions);
    dom.shotTakesList.appendChild(row);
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

  // Populate Run dropdown
  dom.runSelect.innerHTML = '';
  for (const r of state.queue) {
    const opt = document.createElement('option');
    opt.value = r.runId;
    const ep = r.episodeTitle ? ` — ${r.episodeTitle}` : '';
    const n8nTag = r.n8nWaiting ? ' [n8n Wait]' : '';
    opt.textContent = `${r.caseId} · ${r.workflowName}${ep} (${(r.shots || []).length} shots)${n8nTag}`;
    if (r.runId === state.selectedRunId) opt.selected = true;
    dom.runSelect.appendChild(opt);
  }

  const run = getSelectedRun();
  const shot = getSelectedShot(run);

  // Render Shot pills
  dom.shotPillsContainer.innerHTML = '';
  const armedValid = Boolean(state.armedState.armed && toEpochMs(state.armedState.armedExpiresAt) > Date.now());
  for (const s of run.shots || []) {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.role = 'tab';
    const isSelected = shot && s.id === shot.id;
    const isArmedThis =
      armedValid && state.armedState.runId === run.runId && state.armedState.shotId === s.id;
    pill.className = `shot-pill${isSelected ? ' selected' : ''}${isArmedThis ? ' armed-pill' : ''}`;

    if (isArmedThis) {
      const dot = document.createElement('span');
      dot.className = 'pill-armed-dot';
      pill.appendChild(dot);
    }

    const icon = s.status === 'approved' ? '✓ ' : (s.takes && s.takes.length ? '● ' : '');
    const label = document.createElement('span');
    label.textContent = `${icon}${s.shotCode}`;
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
    dom.shotStatusBadge.textContent = 'Chờ tạo Shot';
    dom.shotStatusBadge.className = 'badge badge-neutral';
    dom.shotMetaChips.innerHTML = '';
    renderArmedBox(run, null);
    if (dom.toggleArmBtn) dom.toggleArmBtn.disabled = true;
    dom.promptTextBox.textContent =
      'Lượt chạy này chưa có Shot nào. Hãy thêm Shot tại /bridge hoặc tạo trọn bộ bằng AI Autopilot.';
    dom.promptCharCount.textContent = '0 ký tự';
    dom.negativePromptBox.textContent = '';
    dom.negativePromptBox.classList.add('hidden');
    dom.assetsStrip.innerHTML = '';
    dom.assetsCountLabel.textContent = '0 ảnh';
    const emptyAssets = document.createElement('div');
    emptyAssets.className = 'assets-empty';
    emptyAssets.textContent = 'Chưa có ảnh tham chiếu vì lượt chạy hiện tại chưa có Shot.';
    dom.assetsStrip.appendChild(emptyAssets);
    dom.shotTakesList.innerHTML = '';
    dom.shotTakesSection.classList.add('hidden');
    return;
  }

  if (dom.toggleArmBtn) dom.toggleArmBtn.disabled = false;

  // Active shot header + badges
  dom.shotCodeTitle.textContent = shot.shotCode;
  dom.flowModeBadge.textContent = getFlowModeDisplay(shot, run);
  dom.shotStatusBadge.textContent = SHOT_STATUS_LABELS[shot.status] || shot.status;
  dom.shotStatusBadge.className =
    shot.status === 'approved'
      ? 'badge badge-success'
      : shot.status === 'qa_review'
        ? 'badge badge-orange'
        : 'badge badge-neutral';

  // Technical metadata chips
  dom.shotMetaChips.innerHTML = '';
  const credits = estimateFlowCredits(shot, run);
  const cameraLabel = CAMERA_LABELS[shot.cameraMovement] || shot.cameraMovement || 'Dolly In';
  const chips = [
    { text: `Tỷ lệ ${shot.aspectRatio || '9:16'}`, cls: 'meta-chip' },
    { text: `${shot.durationSec || 6}s`, cls: 'meta-chip' },
    { text: shot.resolution || '720p', cls: 'meta-chip' },
    { text: `~${credits} Flow Credits`, cls: 'meta-chip credits-chip' },
    { text: `Camera: ${cameraLabel}`, cls: 'meta-chip' },
  ];
  for (const ch of chips) {
    const span = document.createElement('span');
    span.className = ch.cls;
    span.textContent = ch.text;
    dom.shotMetaChips.appendChild(span);
  }

  // Armed Auto-Catch box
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

  // Ingredients & previous last_frame strip
  renderAssetsStrip(run, shot);

  // Existing takes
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

  const expMs = toEpochMs(state.armedState.armedExpiresAt);
  const currentlyArmedThis =
    state.armedState.armed &&
    expMs > Date.now() &&
    state.armedState.runId === run.runId &&
    state.armedState.shotId === shot.id;

  const payload = currentlyArmedThis
    ? { armed: false, runId: run.runId, nodeId: run.nodeId, episodeTitle: run.episodeTitle }
    : {
        armed: true,
        runId: run.runId,
        nodeId: run.nodeId,
        shotId: shot.id,
        shotCode: shot.shotCode,
        episodeTitle: run.episodeTitle || null,
      };

  const res = await sendBgMessage({ type: 'SET_ARMED_STATE', payload });
  if (res && res.ok && res.armedState) {
    state.armedState = res.armedState;
    renderWorkbench();
    // Immediately sync armed state to FlowForge Studio header badge
    sendHeartbeat().catch(() => {});
    if (res.armedState.armed) {
      showToast(`Đã bật Auto-Catch cho ${shot.shotCode} (hiệu lực 30 phút).`, 'success');
    } else {
      showToast('Đã tắt Auto-Catch.', 'default');
    }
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

async function approveTakeById(takeId) {
  if (!takeId) return;
  try {
    const res = await apiRequest(`/api/bridge/extension/takes/${encodeURIComponent(takeId)}/approve`, {
      method: 'POST',
    });
    if (res.ok) {
      showToast('Đã duyệt Take thành công!', 'success');
      await fetchQueue();
    } else {
      showToast((res.data && res.data.error) || `Duyệt Take thất bại (HTTP ${res.status}).`, 'error');
    }
  } catch {
    showToast('Không kết nối được tới FlowForge Studio.', 'error');
  }
}

async function handleUndoCaughtTake() {
  const caught = state.lastCaughtTake;
  const takeId = caught && caught.take && caught.take.id;
  if (!takeId) return;

  dom.undoCaughtBtn.disabled = true;
  try {
    const res = await apiRequest(`/api/bridge/extension/takes/${encodeURIComponent(takeId)}/undo-ingest`, {
      method: 'POST',
    });
    if (res.ok) {
      await sendBgMessage({ type: 'CLEAR_LAST_CAUGHT' });
      state.lastCaughtTake = null;
      dom.reassignRow.classList.add('hidden');
      showToast('Đã hoàn tác Take vừa nạp.', 'default');
      renderWorkbench();
      await fetchQueue();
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
  const run = state.queue.find((r) => r.runId === runId) || getSelectedRun();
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
      if (state.armedState.armed && state.armedState.runId === targetRunId) {
        const disarmRes = await sendBgMessage({
          type: 'SET_ARMED_STATE',
          payload: { armed: false, runId: targetRunId },
        });
        if (disarmRes && disarmRes.ok) state.armedState = disarmRes.armedState;
      }
      if (state.lastCaughtTake && state.lastCaughtTake.runId === targetRunId) {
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
  state.armedState = {
    armed: false,
    runId: null,
    nodeId: null,
    shotId: null,
    shotCode: null,
    episodeTitle: null,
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
    state.lastCaughtTake = message.payload || null;
    state.lastCatchError = null;
    if (message.armedState) {
      state.armedState = message.armedState;
      if (message.armedState.armed && message.armedState.shotId) {
        state.selectedShotId = message.armedState.shotId;
      }
    }
    sendBgMessage({ type: 'CLEAR_BADGE' });
    renderWorkbench();
    fetchQueue();
    if (state.recentDrawerOpen) loadRecentDownloads();
    showToast(
      `Đã bắt tự động video cho ${(message.payload && message.payload.shotCode) || 'Shot'}!`,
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
  // 1-second countdown refresh for 30-min armed TTL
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

  // Periodic Flow tab detection so button stays accurate when switching tabs
  state.tabPollTimer = setInterval(() => {
    refreshFlowTabStatus();
  }, 4000);
}

// ---------------------------------------------------------------------------
// Wire DOM Events & Bootstrap
// ---------------------------------------------------------------------------

function wireEvents() {
  dom.refreshBtn.addEventListener('click', () => {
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

  dom.approveCaughtBtn.addEventListener('click', async () => {
    const takeId = state.lastCaughtTake && state.lastCaughtTake.take && state.lastCaughtTake.take.id;
    if (takeId) await approveTakeById(takeId);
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
    state.selectedRunId = dom.runSelect.value;
    const run = getSelectedRun();
    state.selectedShotId = run && run.shots && run.shots[0] ? run.shots[0].id : null;
    renderWorkbench();
    if (state.recentDrawerOpen) renderRecentDownloads();
  });

  dom.resumeRunBtn.addEventListener('click', () => {
    const run = getSelectedRun();
    if (run) resumeRunById(run.runId, run.nodeId);
  });

  dom.toggleArmBtn.addEventListener('click', handleToggleArm);

  dom.copyPromptMiniBtn.addEventListener('click', async () => {
    const shot = getSelectedShot();
    const promptText = getCompiledPrompt(shot);
    if (!promptText) return;
    try {
      await navigator.clipboard.writeText(promptText);
      showToast('Đã copy prompt vào clipboard!', 'success', 2200);
    } catch {
      showToast('Không thể copy prompt.', 'error');
    }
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

  // Clear caught badge ('✓') as soon as user opens Side Panel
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
