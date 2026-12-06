import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ExecutionMode, ExtensionArmedState, MaskedSettingsResponse } from '@shared/index';

export interface LocalSecrets {
  geminiApiKey: string;
  vertexApiKey: string;
  vertexProjectId: string;
  vertexLocation: string;
  youtubeAccessToken: string;
  tiktokAccessToken: string;
  igAccessToken: string;
  postizWebhookUrl: string;
  n8nWebhookUrl: string;
  maxConcurrency: number;
  vnWatermarkStrictMode: boolean;
  defaultExecutionMode: ExecutionMode;
  extensionPairingToken: string;
  pairedExtensionId: string | null;
  allowedDownloadsDir: string;
  demoCleared: boolean;
}

export interface DataPaths {
  dataDir: string;
  dbPath: string;
  secretsPath: string;
  artifactsDir: string;
  watchFolderDir: string;
  importsDir: string;
}

export function resolveDataPaths(overrideDataDir?: string): DataPaths {
  const dataDir = path.resolve(
    overrideDataDir ?? process.env.FLOWFORGE_DATA_DIR ?? path.resolve(process.cwd(), 'data'),
  );
  const artifactsDir = path.join(dataDir, 'artifacts');
  const watchFolderDir = path.join(dataDir, 'flow-inbox');
  const importsDir = path.join(dataDir, 'imports');
  const dbPath = path.join(dataDir, 'flowforge.sqlite');
  const secretsPath = path.join(dataDir, 'secrets.local.json');

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.mkdirSync(watchFolderDir, { recursive: true });
  fs.mkdirSync(importsDir, { recursive: true });

  return {
    dataDir,
    dbPath,
    secretsPath,
    artifactsDir,
    watchFolderDir,
    importsDir,
  };
}

export function openDatabase(dbPath: string): DatabaseSync {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
  `);
  return db;
}

export function isWalModeEnabled(db: DatabaseSync): boolean {
  const row = db.prepare('PRAGMA journal_mode;').get() as { journal_mode?: string } | undefined;
  return (row?.journal_mode ?? '').toLowerCase() === 'wal';
}

const txDepthByDb = new WeakMap<DatabaseSync, number>();

/**
 * Reentrant SQLite transaction helper using a per-connection depth counter and
 * nested `SAVEPOINT` frames so nested `withTransaction` calls never throw
 * `cannot start a transaction within a transaction`.
 */
export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  const depth = txDepthByDb.get(db) ?? 0;

  if (depth === 0) {
    db.exec('BEGIN IMMEDIATE');
    txDepthByDb.set(db, 1);
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback error if transaction already closed
      }
      throw error;
    } finally {
      txDepthByDb.set(db, 0);
    }
  }

  const nextDepth = depth + 1;
  const savepointName = `sp_ff_${nextDepth}`;
  db.exec(`SAVEPOINT ${savepointName}`);
  txDepthByDb.set(db, nextDepth);
  try {
    const result = fn();
    db.exec(`RELEASE SAVEPOINT ${savepointName}`);
    return result;
  } catch (error) {
    try {
      db.exec(`ROLLBACK TO SAVEPOINT ${savepointName}`);
      db.exec(`RELEASE SAVEPOINT ${savepointName}`);
    } catch {
      // Ignore savepoint rollback errors if outer transaction was aborted
    }
    throw error;
  } finally {
    txDepthByDb.set(db, depth);
  }
}

let singletonDb: DatabaseSync | null = null;
let singletonDbPath: string | null = null;

export function getDb(overrideDataDir?: string): DatabaseSync {
  const paths = resolveDataPaths(overrideDataDir);
  if (singletonDb && singletonDbPath === paths.dbPath) {
    return singletonDb;
  }
  if (singletonDb) {
    singletonDb.close();
  }
  singletonDb = openDatabase(paths.dbPath);
  singletonDbPath = paths.dbPath;
  return singletonDb;
}

export function closeDb(): void {
  if (singletonDb) {
    singletonDb.close();
    singletonDb = null;
    singletonDbPath = null;
  }
}

// ============================================================================
// Live Extension Heartbeat State (Isolated per dataDir, 35s stale threshold)
// ============================================================================

export const EXTENSION_HEARTBEAT_STALE_MS = 35_000;

export interface ExtensionLiveState {
  extensionVersion: string | null;
  activeTabUrl: string | null;
  armedState: ExtensionArmedState | null;
  lastSeenAt: string | null;
  lastSeenMs: number | null;
  extensionId: string | null;
}

const extensionLiveByDataDir = new Map<string, ExtensionLiveState>();

function liveStateKey(overrideDataDir?: string): string {
  const resolved = resolveDataPaths(overrideDataDir).dataDir;
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function getExtensionLiveState(overrideDataDir?: string): ExtensionLiveState {
  return (
    extensionLiveByDataDir.get(liveStateKey(overrideDataDir)) ?? {
      extensionVersion: null,
      activeTabUrl: null,
      armedState: null,
      lastSeenAt: null,
      lastSeenMs: null,
      extensionId: null,
    }
  );
}

export function recordExtensionHeartbeat(
  update: {
    extensionVersion?: string | null;
    activeTabUrl?: string | null;
    armedState?: ExtensionArmedState | null;
    extensionId?: string | null;
  },
  overrideDataDir?: string,
): ExtensionLiveState {
  const key = liveStateKey(overrideDataDir);
  const prev = getExtensionLiveState(overrideDataDir);
  const nowMs = Date.now();
  const next: ExtensionLiveState = {
    extensionVersion: update.extensionVersion ?? prev.extensionVersion ?? '1.0.0',
    activeTabUrl: update.activeTabUrl !== undefined ? update.activeTabUrl : prev.activeTabUrl,
    armedState: update.armedState !== undefined ? update.armedState : prev.armedState,
    lastSeenAt: new Date(nowMs).toISOString(),
    lastSeenMs: nowMs,
    extensionId: update.extensionId !== undefined ? update.extensionId : prev.extensionId,
  };
  extensionLiveByDataDir.set(key, next);
  return next;
}

export function clearExtensionLiveState(overrideDataDir?: string): void {
  extensionLiveByDataDir.delete(liveStateKey(overrideDataDir));
}

export function isExtensionConnected(overrideDataDir?: string): boolean {
  const state = getExtensionLiveState(overrideDataDir);
  if (state.lastSeenMs === null) return false;
  return Date.now() - state.lastSeenMs <= EXTENSION_HEARTBEAT_STALE_MS;
}

// ============================================================================
// Secrets Persistence (data/secrets.local.json — strictly gitignored, 0o600)
// ============================================================================

export function getDefaultDownloadsDir(): string {
  return path.join(os.homedir(), 'Downloads');
}

export function generateExtensionPairingToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function maskSecret(secret: string | undefined | null): string | null {
  if (!secret) return null;
  const trimmed = secret.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••••${trimmed.slice(-4)}`;
}

function isMaskedPlaceholder(value: string | undefined): boolean {
  return typeof value === 'string' && value.includes('••••');
}

function writeSecretsFile(secretsPath: string, data: LocalSecrets): void {
  fs.writeFileSync(secretsPath, JSON.stringify(data, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });
}

export function loadSecrets(overrideDataDir?: string): LocalSecrets {
  const paths = resolveDataPaths(overrideDataDir);
  const defaultDownloadsDir =
    process.env.FLOWFORGE_ALLOWED_DOWNLOADS_DIR?.trim() || getDefaultDownloadsDir();

  const envDefaults: LocalSecrets = {
    geminiApiKey: process.env.GEMINI_API_KEY ?? '',
    vertexApiKey: process.env.VERTEX_API_KEY ?? '',
    vertexProjectId: process.env.VERTEX_PROJECT_ID ?? '',
    vertexLocation: process.env.VERTEX_LOCATION ?? 'us-central1',
    youtubeAccessToken: process.env.YOUTUBE_ACCESS_TOKEN ?? '',
    tiktokAccessToken: process.env.TIKTOK_ACCESS_TOKEN ?? '',
    igAccessToken: process.env.IG_ACCESS_TOKEN ?? '',
    postizWebhookUrl: process.env.POSTIZ_WEBHOOK_URL ?? '',
    n8nWebhookUrl: process.env.N8N_WEBHOOK_URL ?? '',
    maxConcurrency: Number(process.env.FLOWFORGE_MAX_CONCURRENCY ?? 4) || 4,
    vnWatermarkStrictMode: (process.env.FLOWFORGE_VN_WATERMARK_STRICT ?? 'true') !== 'false',
    defaultExecutionMode: 'hybrid_flow_bridge',
    extensionPairingToken: '',
    pairedExtensionId: null,
    allowedDownloadsDir: defaultDownloadsDir,
    demoCleared: false,
  };

  let parsed: Partial<LocalSecrets> = {};
  let needsPersist = false;

  if (fs.existsSync(paths.secretsPath)) {
    try {
      const raw = fs.readFileSync(paths.secretsPath, 'utf-8');
      parsed = JSON.parse(raw) as Partial<LocalSecrets>;
    } catch {
      parsed = {};
      needsPersist = true;
    }
  } else {
    needsPersist = true;
  }

  let token = typeof parsed.extensionPairingToken === 'string' ? parsed.extensionPairingToken.trim() : '';
  if (token.length < 32) {
    token = generateExtensionPairingToken();
    needsPersist = true;
  }

  const loaded: LocalSecrets = {
    geminiApiKey: parsed.geminiApiKey || envDefaults.geminiApiKey,
    vertexApiKey: parsed.vertexApiKey || envDefaults.vertexApiKey,
    vertexProjectId: parsed.vertexProjectId ?? envDefaults.vertexProjectId,
    vertexLocation: parsed.vertexLocation || envDefaults.vertexLocation,
    youtubeAccessToken: parsed.youtubeAccessToken || envDefaults.youtubeAccessToken,
    tiktokAccessToken: parsed.tiktokAccessToken || envDefaults.tiktokAccessToken,
    igAccessToken: parsed.igAccessToken || envDefaults.igAccessToken,
    postizWebhookUrl: parsed.postizWebhookUrl ?? envDefaults.postizWebhookUrl,
    n8nWebhookUrl: parsed.n8nWebhookUrl ?? envDefaults.n8nWebhookUrl,
    maxConcurrency:
      typeof parsed.maxConcurrency === 'number'
        ? Math.max(1, Math.min(8, Math.round(parsed.maxConcurrency)))
        : envDefaults.maxConcurrency,
    vnWatermarkStrictMode:
      typeof parsed.vnWatermarkStrictMode === 'boolean'
        ? parsed.vnWatermarkStrictMode
        : envDefaults.vnWatermarkStrictMode,
    defaultExecutionMode: parsed.defaultExecutionMode ?? envDefaults.defaultExecutionMode,
    extensionPairingToken: token,
    pairedExtensionId:
      typeof parsed.pairedExtensionId === 'string' && /^[a-p]{32}$/.test(parsed.pairedExtensionId)
        ? parsed.pairedExtensionId
        : null,
    allowedDownloadsDir:
      typeof parsed.allowedDownloadsDir === 'string' && parsed.allowedDownloadsDir.trim().length > 0
        ? parsed.allowedDownloadsDir.trim()
        : envDefaults.allowedDownloadsDir,
    demoCleared:
      typeof parsed.demoCleared === 'boolean' ? parsed.demoCleared : envDefaults.demoCleared,
  };

  if (needsPersist) {
    try {
      writeSecretsFile(paths.secretsPath, loaded);
    } catch {
      // Ignore write error only if directory is read-only
    }
  }

  return loaded;
}

export function saveSecrets(
  patch: Partial<LocalSecrets>,
  overrideDataDir?: string,
): LocalSecrets {
  const paths = resolveDataPaths(overrideDataDir);
  const current = loadSecrets(overrideDataDir);

  const next: LocalSecrets = {
    geminiApiKey:
      patch.geminiApiKey !== undefined && !isMaskedPlaceholder(patch.geminiApiKey)
        ? patch.geminiApiKey.trim()
        : current.geminiApiKey,
    vertexApiKey:
      patch.vertexApiKey !== undefined && !isMaskedPlaceholder(patch.vertexApiKey)
        ? patch.vertexApiKey.trim()
        : current.vertexApiKey,
    vertexProjectId:
      patch.vertexProjectId !== undefined ? patch.vertexProjectId.trim() : current.vertexProjectId,
    vertexLocation:
      patch.vertexLocation !== undefined && patch.vertexLocation.trim().length > 0
        ? patch.vertexLocation.trim()
        : current.vertexLocation,
    youtubeAccessToken:
      patch.youtubeAccessToken !== undefined && !isMaskedPlaceholder(patch.youtubeAccessToken)
        ? patch.youtubeAccessToken.trim()
        : current.youtubeAccessToken,
    tiktokAccessToken:
      patch.tiktokAccessToken !== undefined && !isMaskedPlaceholder(patch.tiktokAccessToken)
        ? patch.tiktokAccessToken.trim()
        : current.tiktokAccessToken,
    igAccessToken:
      patch.igAccessToken !== undefined && !isMaskedPlaceholder(patch.igAccessToken)
        ? patch.igAccessToken.trim()
        : current.igAccessToken,
    postizWebhookUrl:
      patch.postizWebhookUrl !== undefined
        ? patch.postizWebhookUrl.trim()
        : current.postizWebhookUrl,
    n8nWebhookUrl:
      patch.n8nWebhookUrl !== undefined ? patch.n8nWebhookUrl.trim() : current.n8nWebhookUrl,
    maxConcurrency:
      typeof patch.maxConcurrency === 'number'
        ? Math.max(1, Math.min(8, Math.round(patch.maxConcurrency)))
        : current.maxConcurrency,
    vnWatermarkStrictMode:
      typeof patch.vnWatermarkStrictMode === 'boolean'
        ? patch.vnWatermarkStrictMode
        : current.vnWatermarkStrictMode,
    defaultExecutionMode: patch.defaultExecutionMode ?? current.defaultExecutionMode,
    // Keep pairing token untouched via generic settings update unless explicitly provided unmasked
    extensionPairingToken:
      patch.extensionPairingToken !== undefined &&
      !isMaskedPlaceholder(patch.extensionPairingToken) &&
      patch.extensionPairingToken.trim().length >= 32
        ? patch.extensionPairingToken.trim()
        : current.extensionPairingToken,
    pairedExtensionId:
      patch.pairedExtensionId !== undefined ? patch.pairedExtensionId : current.pairedExtensionId,
    allowedDownloadsDir:
      patch.allowedDownloadsDir !== undefined && patch.allowedDownloadsDir.trim().length > 0
        ? patch.allowedDownloadsDir.trim()
        : current.allowedDownloadsDir,
    demoCleared:
      typeof patch.demoCleared === 'boolean' ? patch.demoCleared : current.demoCleared,
  };

  writeSecretsFile(paths.secretsPath, next);
  return next;
}

export function rotateExtensionPairingToken(overrideDataDir?: string): {
  token: string;
  tokenMasked: string;
  pairedExtensionId: null;
  rotatedAt: string;
} {
  const newToken = generateExtensionPairingToken();
  saveSecrets(
    {
      extensionPairingToken: newToken,
      pairedExtensionId: null,
    },
    overrideDataDir,
  );
  clearExtensionLiveState(overrideDataDir);
  return {
    token: newToken,
    tokenMasked: maskSecret(newToken) ?? '••••••••',
    pairedExtensionId: null,
    rotatedAt: new Date().toISOString(),
  };
}

export function unpairExtension(overrideDataDir?: string): {
  pairedExtensionId: null;
} {
  saveSecrets({ pairedExtensionId: null }, overrideDataDir);
  clearExtensionLiveState(overrideDataDir);
  return { pairedExtensionId: null };
}

export function pinPairedExtensionId(extId: string, overrideDataDir?: string): LocalSecrets {
  return saveSecrets({ pairedExtensionId: extId }, overrideDataDir);
}

export function getMaskedSettings(overrideDataDir?: string): MaskedSettingsResponse {
  const paths = resolveDataPaths(overrideDataDir);
  const secrets = loadSecrets(overrideDataDir);
  const liveState = getExtensionLiveState(overrideDataDir);
  return {
    geminiApiKeyMasked: maskSecret(secrets.geminiApiKey),
    geminiApiConfigured: secrets.geminiApiKey.trim().length > 0,
    vertexApiKeyMasked: maskSecret(secrets.vertexApiKey),
    vertexApiConfigured:
      secrets.vertexApiKey.trim().length > 0 || secrets.vertexProjectId.trim().length > 0,
    vertexProjectId: secrets.vertexProjectId,
    vertexLocation: secrets.vertexLocation,
    youtubeAccessTokenMasked: maskSecret(secrets.youtubeAccessToken),
    tiktokAccessTokenMasked: maskSecret(secrets.tiktokAccessToken),
    igAccessTokenMasked: maskSecret(secrets.igAccessToken),
    postizWebhookUrl: secrets.postizWebhookUrl,
    n8nWebhookUrl: secrets.n8nWebhookUrl,
    maxConcurrency: secrets.maxConcurrency,
    vnWatermarkStrictMode: secrets.vnWatermarkStrictMode,
    defaultExecutionMode: secrets.defaultExecutionMode,
    watchFolderPath: paths.watchFolderDir,
    dataDir: paths.dataDir,
    // Strictly masked — NEVER return raw extensionPairingToken over GET/PUT /api/settings!
    extensionPairingTokenMasked: maskSecret(secrets.extensionPairingToken),
    pairedExtensionId: secrets.pairedExtensionId,
    allowedDownloadsDir: secrets.allowedDownloadsDir,
    extensionConnected: isExtensionConnected(overrideDataDir),
    extensionLastSeenAt: liveState.lastSeenAt,
    demoCleared: secrets.demoCleared,
  };
}
