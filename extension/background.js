// FlowForge Companion — MV3 Event-Driven Background Service Worker
// Pure synchronous top-level listeners; persistent state stored in chrome.storage.local.

const DEFAULT_SERVER_URL = 'http://127.0.0.1:3001';
const ARMED_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_INGESTED_IDS = 50;
const MIN_MEDIA_BYTES = 1024;
const ALLOWED_MEDIA_EXTS = new Set(['.mp4', '.webm', '.mov', '.gif']);

const STORAGE_KEYS = {
  SERVER_URL: 'serverUrl',
  EXT_TOKEN: 'extToken',
  ARMED_STATE: 'armedState',
  INGESTED_IDS: 'ingestedDownloadIds',
  LAST_CAUGHT: 'lastCaughtTake',
  LAST_ERROR: 'lastCatchError',
};

const DEFAULT_ARMED_STATE = Object.freeze({
  armed: false,
  runId: null,
  nodeId: null,
  shotId: null,
  shotCode: null,
  episodeTitle: null,
  armedAt: null,
  armedExpiresAt: null,
});

// Guard against duplicate onChanged fires within the same SW lifetime
const inFlightDownloadIds = new Set();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sanitizeServerUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return DEFAULT_SERVER_URL;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:') return DEFAULT_SERVER_URL;
    const host = u.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]') {
      return DEFAULT_SERVER_URL;
    }
    return `${u.protocol}//${u.host}`;
  } catch {
    return DEFAULT_SERVER_URL;
  }
}

function getFileExtension(filePath) {
  if (typeof filePath !== 'string') return '';
  const cleaned = filePath.trim();
  const lastSlash = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  const base = lastSlash >= 0 ? cleaned.slice(lastSlash + 1) : cleaned;
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return '';
  return base.slice(dot).toLowerCase();
}

function getBasename(filePath) {
  if (typeof filePath !== 'string') return '';
  const lastSlash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return lastSlash >= 0 ? filePath.slice(lastSlash + 1) : filePath;
}

function isFlowTabUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (host === 'flow.google' || host === 'flow.google.com') return true;
    if (host === 'labs.google' && (u.pathname === '/fx' || u.pathname.startsWith('/fx/'))) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isFlowDownloadUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let target = rawUrl.trim();
  let isBlob = false;
  if (target.startsWith('blob:')) {
    isBlob = true;
    target = target.slice('blob:'.length);
  }
  try {
    const u = new URL(target);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (host === 'flow.google' || host === 'flow.google.com' || host === 'labs.google') {
      return true;
    }
    if (!isBlob) {
      if (host === 'storage.googleapis.com' || host.endsWith('.storage.googleapis.com')) {
        return true;
      }
      if (host === 'googleusercontent.com' || host.endsWith('.googleusercontent.com')) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

function effectiveFileSize(item) {
  if (!item) return 0;
  if (typeof item.fileSize === 'number' && item.fileSize > 0) return item.fileSize;
  if (typeof item.bytesReceived === 'number' && item.bytesReceived > 0) return item.bytesReceived;
  return 0;
}

async function ensureSidePanelBehavior() {
  try {
    if (chrome.sidePanel && typeof chrome.sidePanel.setPanelBehavior === 'function') {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    }
  } catch {
    // Ignore on browsers without sidePanel behavior support
  }
}

async function setActionBadge(text, bgColor = '#FF5A1F') {
  try {
    await chrome.action.setBadgeText({ text });
    if (text) {
      await chrome.action.setBadgeBackgroundColor({ color: bgColor });
      if (typeof chrome.action.setBadgeTextColor === 'function') {
        await chrome.action.setBadgeTextColor({ color: '#FFFFFF' });
      }
    }
  } catch {
    // Ignore badge errors
  }
}

function safeNotifySidePanel(message) {
  try {
    const maybePromise = chrome.runtime.sendMessage(message);
    if (maybePromise && typeof maybePromise.catch === 'function') {
      maybePromise.catch(() => {
        // Side Panel may be closed — safely swallow error
      });
    }
  } catch {
    // Safely swallow
  }
}

function appendIngestedId(existingIds, downloadId) {
  const list = Array.isArray(existingIds) ? existingIds.filter((id) => id !== downloadId) : [];
  list.push(downloadId);
  if (list.length > MAX_INGESTED_IDS) {
    return list.slice(list.length - MAX_INGESTED_IDS);
  }
  return list;
}

function toEpochMs(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

async function readLocalState() {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.SERVER_URL,
    STORAGE_KEYS.EXT_TOKEN,
    STORAGE_KEYS.ARMED_STATE,
    STORAGE_KEYS.INGESTED_IDS,
    STORAGE_KEYS.LAST_CAUGHT,
    STORAGE_KEYS.LAST_ERROR,
  ]);
  const rawArmed = data[STORAGE_KEYS.ARMED_STATE] || { ...DEFAULT_ARMED_STATE };
  let armedState = { ...DEFAULT_ARMED_STATE, ...rawArmed };

  // Enforce 30-minute TTL on read
  if (armedState.armed) {
    const exp = toEpochMs(armedState.armedExpiresAt);
    if (!exp || Date.now() >= exp) {
      armedState = {
        ...armedState,
        armed: false,
        armedAt: null,
        armedExpiresAt: null,
      };
      await chrome.storage.local.set({ [STORAGE_KEYS.ARMED_STATE]: armedState });
    }
  }

  return {
    serverUrl: sanitizeServerUrl(data[STORAGE_KEYS.SERVER_URL]),
    extToken: typeof data[STORAGE_KEYS.EXT_TOKEN] === 'string' ? data[STORAGE_KEYS.EXT_TOKEN].trim() : '',
    armedState,
    ingestedDownloadIds: Array.isArray(data[STORAGE_KEYS.INGESTED_IDS])
      ? data[STORAGE_KEYS.INGESTED_IDS]
      : [],
    lastCaughtTake: data[STORAGE_KEYS.LAST_CAUGHT] || null,
    lastCatchError: data[STORAGE_KEYS.LAST_ERROR] || null,
  };
}

async function hasOpenFlowTabInCurrentWindow() {
  try {
    const windowTabs = await chrome.tabs.query({ lastFocusedWindow: true });
    if (Array.isArray(windowTabs) && windowTabs.some((t) => isFlowTabUrl(t.url))) {
      return true;
    }
    const activeTabs = await chrome.tabs.query({ active: true });
    return Array.isArray(activeTabs) && activeTabs.some((t) => isFlowTabUrl(t.url));
  } catch {
    return false;
  }
}

async function getActiveAndFlowTabInfo() {
  let activeTabUrl = '';
  let flowTab = null;
  try {
    const windowTabs = await chrome.tabs.query({ lastFocusedWindow: true });
    if (Array.isArray(windowTabs)) {
      const active = windowTabs.find((t) => t.active);
      if (active && typeof active.url === 'string') {
        activeTabUrl = active.url;
        if (isFlowTabUrl(active.url)) {
          flowTab = { id: active.id, url: active.url, title: active.title || 'Google Flow', isActive: true };
        }
      }
      if (!flowTab) {
        const anyFlow = windowTabs.find((t) => isFlowTabUrl(t.url));
        if (anyFlow) {
          flowTab = { id: anyFlow.id, url: anyFlow.url, title: anyFlow.title || 'Google Flow', isActive: false };
        }
      }
    }
    if (!flowTab) {
      const allTabs = await chrome.tabs.query({});
      const anyFlow = (allTabs || []).find((t) => isFlowTabUrl(t.url));
      if (anyFlow) {
        flowTab = { id: anyFlow.id, url: anyFlow.url, title: anyFlow.title || 'Google Flow', isActive: Boolean(anyFlow.active) };
      }
    }
  } catch {
    // Ignore tab query failure
  }
  return { activeTabUrl, flowTab };
}

function buildNextArmedState(currentArmed, responseData, isAutoSource) {
  const nextShot = responseData && responseData.nextShot ? responseData.nextShot : null;
  const nextShotId = nextShot ? nextShot.id || nextShot.shotId || null : null;
  const nextShotCode = nextShot ? nextShot.shotCode || nextShot.code || null : null;

  if (!isAutoSource && !currentArmed.armed) {
    return currentArmed;
  }

  if (nextShotId) {
    const now = Date.now();
    return {
      armed: true,
      runId: currentArmed.runId,
      nodeId: currentArmed.nodeId,
      shotId: nextShotId,
      shotCode: nextShotCode || 'Next Shot',
      episodeTitle: currentArmed.episodeTitle || null,
      armedAt: new Date(now).toISOString(),
      armedExpiresAt: new Date(now + ARMED_TTL_MS).toISOString(),
    };
  }

  // Last shot captured — auto-disarm so stray future downloads are never ingested
  return {
    ...DEFAULT_ARMED_STATE,
    runId: currentArmed.runId,
    nodeId: currentArmed.nodeId,
    episodeTitle: currentArmed.episodeTitle || null,
  };
}

async function performAutoIngest({ item, runId, nodeId, shotId, shotCode, episodeTitle, source }) {
  const state = await readLocalState();
  if (!state.extToken) {
    const errRecord = {
      code: 'NOT_PAIRED',
      message: 'Chưa ghép nối Pairing Token với FlowForge Studio.',
      fileName: getBasename(item.filename),
      filePath: item.filename,
      downloadId: item.id,
      at: Date.now(),
    };
    await chrome.storage.local.set({ [STORAGE_KEYS.LAST_ERROR]: errRecord });
    safeNotifySidePanel({ type: 'AUTO_INGEST_ERROR', payload: errRecord });
    return { ok: false, status: 401, code: 'NOT_PAIRED', error: errRecord.message };
  }

  const endpoint = `${state.serverUrl}/api/bridge/extension/auto-ingest`;
  const payload = {
    runId,
    shotId,
    filePath: item.filename,
    downloadId: item.id,
    sourceUrl: item.finalUrl || item.url || item.referrer || '',
    mime: item.mime || '',
  };

  let res;
  let data = null;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FlowForge-Ext-Token': state.extToken,
      },
      body: JSON.stringify(payload),
    });
    data = await res.json().catch(() => null);
  } catch (err) {
    const errRecord = {
      code: 'NETWORK_ERROR',
      message: `Không kết nối được tới FlowForge Studio (${state.serverUrl}). Hãy kiểm tra server đang chạy.`,
      fileName: getBasename(item.filename),
      filePath: item.filename,
      downloadId: item.id,
      at: Date.now(),
    };
    await chrome.storage.local.set({ [STORAGE_KEYS.LAST_ERROR]: errRecord });
    await setActionBadge('!', '#DC2626');
    safeNotifySidePanel({ type: 'AUTO_INGEST_ERROR', payload: errRecord });
    return { ok: false, status: 0, code: 'NETWORK_ERROR', error: errRecord.message };
  }

  if (!res.ok) {
    const code = (data && data.code) || `HTTP_${res.status}`;
    const errMsg =
      (data && (data.error || data.message)) ||
      (code === 'PATH_OUTSIDE_ALLOWLIST'
        ? 'Thư mục tải xuống của Chrome nằm ngoài vùng cho phép của FlowForge.'
        : `Nạp video thất bại (HTTP ${res.status}).`);
    const errRecord = {
      code,
      status: res.status,
      message: errMsg,
      fileName: getBasename(item.filename),
      filePath: item.filename,
      downloadId: item.id,
      at: Date.now(),
    };
    await chrome.storage.local.set({ [STORAGE_KEYS.LAST_ERROR]: errRecord });
    await setActionBadge('!', '#DC2626');
    safeNotifySidePanel({ type: 'AUTO_INGEST_ERROR', payload: errRecord });
    return { ok: false, status: res.status, code, error: errMsg };
  }

  const nextIds = appendIngestedId(state.ingestedDownloadIds, item.id);
  const effectiveArmedContext = {
    ...state.armedState,
    runId: runId || state.armedState.runId,
    nodeId: nodeId || state.armedState.nodeId,
    episodeTitle: episodeTitle || state.armedState.episodeTitle,
  };
  const nextArmedState =
    source === 'auto' || (state.armedState.armed && state.armedState.shotId === shotId)
      ? buildNextArmedState(effectiveArmedContext, data, source === 'auto')
      : state.armedState;

  const caughtRecord = {
    take: data && data.take ? data.take : null,
    videoUrl: (data && data.videoUrl) || (data && data.take && data.take.videoUrl) || '',
    lastFrameUrl: (data && data.lastFrameUrl) || (data && data.take && data.take.lastFrameUrl) || null,
    metrics: (data && data.metrics) || null,
    nextShot: (data && data.nextShot) || null,
    runId,
    nodeId: nodeId || state.armedState.nodeId || null,
    shotId,
    shotCode: shotCode || state.armedState.shotCode || (data && data.take && data.take.shotCode) || 'Shot',
    fileName: getBasename(item.filename),
    filePath: item.filename,
    downloadId: item.id,
    caughtAt: Date.now(),
    source,
  };

  await chrome.storage.local.set({
    [STORAGE_KEYS.INGESTED_IDS]: nextIds,
    [STORAGE_KEYS.LAST_CAUGHT]: caughtRecord,
    [STORAGE_KEYS.ARMED_STATE]: nextArmedState,
    [STORAGE_KEYS.LAST_ERROR]: null,
  });

  await setActionBadge('✓', '#FF5A1F');
  safeNotifySidePanel({
    type: 'TAKE_CAUGHT',
    payload: caughtRecord,
    armedState: nextArmedState,
  });

  return {
    ok: true,
    data: caughtRecord,
    armedState: nextArmedState,
  };
}

async function handleDownloadCompleted(downloadId) {
  if (typeof downloadId !== 'number' || inFlightDownloadIds.has(downloadId)) return;
  inFlightDownloadIds.add(downloadId);

  try {
    // Check raw armed state first so we can notify cleanly on TTL expiry
    const rawStore = await chrome.storage.local.get([
      STORAGE_KEYS.ARMED_STATE,
      STORAGE_KEYS.INGESTED_IDS,
    ]);
    const rawArmed = rawStore[STORAGE_KEYS.ARMED_STATE];
    if (!rawArmed || rawArmed.armed !== true || !rawArmed.runId || !rawArmed.shotId) {
      return;
    }

    const exp = toEpochMs(rawArmed.armedExpiresAt);
    if (!exp || Date.now() >= exp) {
      const disarmed = {
        ...DEFAULT_ARMED_STATE,
        runId: rawArmed.runId || null,
        nodeId: rawArmed.nodeId || null,
        episodeTitle: rawArmed.episodeTitle || null,
      };
      await chrome.storage.local.set({ [STORAGE_KEYS.ARMED_STATE]: disarmed });
      safeNotifySidePanel({ type: 'ARMED_STATE_EXPIRED', armedState: disarmed });
      return;
    }

    const ingestedIds = Array.isArray(rawStore[STORAGE_KEYS.INGESTED_IDS])
      ? rawStore[STORAGE_KEYS.INGESTED_IDS]
      : [];
    if (ingestedIds.includes(downloadId)) {
      return;
    }

    const results = await chrome.downloads.search({ id: downloadId });
    const item = Array.isArray(results) ? results[0] : null;
    if (!item || item.exists === false) return;
    if (!item.filename || typeof item.filename !== 'string') return;
    if (!(effectiveFileSize(item) > MIN_MEDIA_BYTES)) return;

    const ext = getFileExtension(item.filename);
    if (!ALLOWED_MEDIA_EXTS.has(ext)) return;

    // Dual-Gate Flow Relevance Check:
    // Tier 1: Download URL / finalUrl / referrer matches official Google Flow / GCS / GoogleUserContent / blob
    const tier1Match =
      isFlowDownloadUrl(item.finalUrl) ||
      isFlowDownloadUrl(item.url) ||
      isFlowDownloadUrl(item.referrer);

    // Tier 2: Active tab OR any open Flow tab in the current window
    const tier2Match = tier1Match ? true : await hasOpenFlowTabInCurrentWindow();

    if (!tier1Match && !tier2Match) {
      return;
    }

    await performAutoIngest({
      item,
      runId: rawArmed.runId,
      nodeId: rawArmed.nodeId || null,
      shotId: rawArmed.shotId,
      shotCode: rawArmed.shotCode || 'Shot',
      episodeTitle: rawArmed.episodeTitle || null,
      source: 'auto',
    });
  } finally {
    inFlightDownloadIds.delete(downloadId);
  }
}

// ---------------------------------------------------------------------------
// Synchronous Top-Level MV3 Listeners
// ---------------------------------------------------------------------------

chrome.runtime.onInstalled.addListener(() => {
  ensureSidePanelBehavior();
});

chrome.runtime.onStartup.addListener(() => {
  ensureSidePanelBehavior();
});

chrome.downloads.onChanged.addListener((delta) => {
  if (delta && delta.state && delta.state.current === 'complete') {
    handleDownloadCompleted(delta.id).catch(() => {
      // Errors handled and surfaced inside handleDownloadCompleted
    });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Security boundary: reject any message not coming from this extension's own pages (never from content scripts)
  if (!sender || sender.id !== chrome.runtime.id || sender.tab) {
    return false;
  }
  if (!message || typeof message.type !== 'string') {
    return false;
  }

  const run = async () => {
    switch (message.type) {
      case 'GET_STATE': {
        const state = await readLocalState();
        const tabInfo = await getActiveAndFlowTabInfo();
        return {
          ok: true,
          armedState: state.armedState,
          lastCaughtTake: state.lastCaughtTake,
          lastCatchError: state.lastCatchError,
          ingestedDownloadIds: state.ingestedDownloadIds,
          activeTabUrl: tabInfo.activeTabUrl,
          flowTab: tabInfo.flowTab,
        };
      }

      case 'SET_ARMED_STATE': {
        const incoming = message.payload || {};
        const armed = Boolean(incoming.armed && incoming.runId && incoming.shotId);
        const now = Date.now();
        const nextArmedState = armed
          ? {
              armed: true,
              runId: String(incoming.runId),
              nodeId: incoming.nodeId ? String(incoming.nodeId) : null,
              shotId: String(incoming.shotId),
              shotCode: incoming.shotCode ? String(incoming.shotCode) : 'Shot',
              episodeTitle: incoming.episodeTitle ? String(incoming.episodeTitle) : null,
              armedAt: new Date(now).toISOString(),
              armedExpiresAt: new Date(now + ARMED_TTL_MS).toISOString(),
            }
          : {
              ...DEFAULT_ARMED_STATE,
              runId: incoming.runId ? String(incoming.runId) : null,
              nodeId: incoming.nodeId ? String(incoming.nodeId) : null,
              episodeTitle: incoming.episodeTitle ? String(incoming.episodeTitle) : null,
            };

        await chrome.storage.local.set({ [STORAGE_KEYS.ARMED_STATE]: nextArmedState });
        return { ok: true, armedState: nextArmedState };
      }

      case 'GET_RECENT_DOWNLOADS': {
        const state = await readLocalState();
        const rawItems = await chrome.downloads.search({
          limit: 30,
          orderBy: ['-startTime'],
          state: 'complete',
        });
        const ingestedSet = new Set(state.ingestedDownloadIds);
        const mediaItems = (rawItems || [])
          .filter((item) => {
            if (!item || item.exists === false || !item.filename) return false;
            if (!(effectiveFileSize(item) > MIN_MEDIA_BYTES)) return false;
            return ALLOWED_MEDIA_EXTS.has(getFileExtension(item.filename));
          })
          .slice(0, 12)
          .map((item) => ({
            id: item.id,
            filename: item.filename,
            basename: getBasename(item.filename),
            fileSize: effectiveFileSize(item),
            mime: item.mime || '',
            startTime: item.startTime || '',
            endTime: item.endTime || '',
            sourceUrl: item.finalUrl || item.url || item.referrer || '',
            alreadyIngested: ingestedSet.has(item.id),
            flowRelevant:
              isFlowDownloadUrl(item.finalUrl) ||
              isFlowDownloadUrl(item.url) ||
              isFlowDownloadUrl(item.referrer),
          }));

        return { ok: true, downloads: mediaItems };
      }

      case 'MANUAL_CATCH_DOWNLOAD': {
        const { downloadId, runId, nodeId, shotId, shotCode, episodeTitle } = message.payload || {};
        if (typeof downloadId !== 'number' || !runId || !shotId) {
          return { ok: false, error: 'Thiếu downloadId, runId hoặc shotId.' };
        }
        const results = await chrome.downloads.search({ id: downloadId });
        const item = Array.isArray(results) ? results[0] : null;
        if (!item || item.exists === false || !item.filename) {
          return { ok: false, error: 'Tệp tải xuống không còn tồn tại trên máy.' };
        }
        return await performAutoIngest({
          item,
          runId: String(runId),
          nodeId: nodeId ? String(nodeId) : null,
          shotId: String(shotId),
          shotCode: shotCode ? String(shotCode) : 'Shot',
          episodeTitle: episodeTitle ? String(episodeTitle) : null,
          source: 'manual',
        });
      }

      case 'CLEAR_BADGE': {
        await setActionBadge('');
        if (message.clearError) {
          await chrome.storage.local.set({ [STORAGE_KEYS.LAST_ERROR]: null });
        }
        return { ok: true };
      }

      case 'CLEAR_LAST_CAUGHT': {
        await chrome.storage.local.set({
          [STORAGE_KEYS.LAST_CAUGHT]: null,
          [STORAGE_KEYS.LAST_ERROR]: null,
        });
        await setActionBadge('');
        return { ok: true };
      }

      case 'GET_ACTIVE_FLOW_TAB': {
        const tabInfo = await getActiveAndFlowTabInfo();
        return { ok: true, ...tabInfo };
      }

      default:
        return { ok: false, error: `Unknown message type: ${message.type}` };
    }
  };

  run()
    .then((resp) => sendResponse(resp))
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });

  return true;
});
