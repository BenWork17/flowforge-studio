import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ExecutionMode, MaskedSettingsResponse } from '@shared/index';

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
}

export interface DataPaths {
  dataDir: string;
  dbPath: string;
  secretsPath: string;
  artifactsDir: string;
  watchFolderDir: string;
}

export function resolveDataPaths(overrideDataDir?: string): DataPaths {
  const dataDir = path.resolve(
    overrideDataDir ?? process.env.FLOWFORGE_DATA_DIR ?? path.resolve(process.cwd(), 'data'),
  );
  const artifactsDir = path.join(dataDir, 'artifacts');
  const watchFolderDir = path.join(dataDir, 'flow-inbox');
  const dbPath = path.join(dataDir, 'flowforge.sqlite');
  const secretsPath = path.join(dataDir, 'secrets.local.json');

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(artifactsDir, { recursive: true });
  fs.mkdirSync(watchFolderDir, { recursive: true });

  return {
    dataDir,
    dbPath,
    secretsPath,
    artifactsDir,
    watchFolderDir,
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

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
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
// Secrets Persistence (data/secrets.local.json — strictly gitignored)
// ============================================================================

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

export function loadSecrets(overrideDataDir?: string): LocalSecrets {
  const paths = resolveDataPaths(overrideDataDir);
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
    defaultExecutionMode: 'dry_run',
  };

  if (!fs.existsSync(paths.secretsPath)) {
    return envDefaults;
  }

  try {
    const raw = fs.readFileSync(paths.secretsPath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LocalSecrets>;
    return {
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
    };
  } catch {
    return envDefaults;
  }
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
  };

  fs.writeFileSync(paths.secretsPath, JSON.stringify(next, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });

  return next;
}

export function getMaskedSettings(overrideDataDir?: string): MaskedSettingsResponse {
  const paths = resolveDataPaths(overrideDataDir);
  const secrets = loadSecrets(overrideDataDir);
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
  };
}
