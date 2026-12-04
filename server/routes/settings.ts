import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { UpdateSettingsRequestSchema } from '@shared/index';
import {
  getMaskedSettings,
  isWalModeEnabled,
  loadSecrets,
  maskSecret,
  resolveDataPaths,
  rotateExtensionPairingToken,
  saveSecrets,
  unpairExtension,
} from '../db/client';
import { seedDatabase } from '../db/seed';
import {
  ExtensionSecurityError,
  assertLocalSensitiveRequest,
  validateAllowedDownloadsDir,
} from '../services/extension-security';
import { checkFfmpegHealth } from '../services/ffmpeg-service';

export function createHealthAndSettingsRoutes(
  db: DatabaseSync,
  overrideDataDir?: string,
): { healthApp: Hono; settingsApp: Hono } {
  const healthApp = new Hono();
  const settingsApp = new Hono();

  healthApp.get('/', async (c) => {
    const ffmpeg = await checkFfmpegHealth();
    const secrets = loadSecrets(overrideDataDir);
    const paths = resolveDataPaths(overrideDataDir);
    return c.json({
      ok: true,
      service: 'flowforge-studio',
      version: '1.0.0',
      nodeVersion: process.version,
      ffmpegAvailable: ffmpeg.available,
      ffmpegVersion: ffmpeg.version,
      sqliteWalMode: isWalModeEnabled(db),
      watchFolderPath: paths.watchFolderDir,
      tracks: {
        geminiApiConfigured: secrets.geminiApiKey.trim().length > 0,
        vertexApiConfigured:
          secrets.vertexApiKey.trim().length > 0 || secrets.vertexProjectId.trim().length > 0,
        youtubeConfigured: secrets.youtubeAccessToken.trim().length > 0,
        tiktokConfigured: secrets.tiktokAccessToken.trim().length > 0,
        webhookConfigured:
          secrets.postizWebhookUrl.trim().length > 0 || secrets.n8nWebhookUrl.trim().length > 0,
      },
      timestamp: new Date().toISOString(),
    });
  });

  // ALWAYS returns masked secrets — raw API keys and extensionPairingToken are NEVER exposed over GET/PUT!
  settingsApp.get('/', (c) => {
    return c.json(getMaskedSettings(overrideDataDir));
  });

  settingsApp.put('/', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = UpdateSettingsRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid settings update', details: parsed.error.flatten() }, 400);
    }

    const patch = { ...parsed.data };
    if (patch.allowedDownloadsDir !== undefined && patch.allowedDownloadsDir.trim().length > 0) {
      try {
        patch.allowedDownloadsDir = validateAllowedDownloadsDir(patch.allowedDownloadsDir);
      } catch (err) {
        if (err instanceof ExtensionSecurityError) {
          return c.json({ error: err.message, code: err.code }, err.status);
        }
        return c.json({ error: err instanceof Error ? err.message : 'Invalid allowedDownloadsDir' }, 400);
      }
    }

    saveSecrets(patch, overrideDataDir);
    return c.json(getMaskedSettings(overrideDataDir));
  });

  // Local-origin-only sensitive token reveal (rejects Sec-Fetch-Site: cross-site & non-localhost Origin)
  settingsApp.post('/extension-token/reveal', (c) => {
    const guard = assertLocalSensitiveRequest(c);
    if (!guard.ok) {
      return c.json({ error: guard.error, code: guard.code }, guard.status);
    }
    const secrets = loadSecrets(overrideDataDir);
    return c.json({
      token: secrets.extensionPairingToken,
      tokenMasked: maskSecret(secrets.extensionPairingToken) ?? '••••••••',
      pairedExtensionId: secrets.pairedExtensionId,
    });
  });

  // Rotate 256-bit pairing token & reset pairedExtensionId pin
  settingsApp.post('/extension-token/rotate', (c) => {
    const guard = assertLocalSensitiveRequest(c);
    if (!guard.ok) {
      return c.json({ error: guard.error, code: guard.code }, guard.status);
    }
    const rotated = rotateExtensionPairingToken(overrideDataDir);
    return c.json(rotated);
  });

  // Unpair pinned Chrome Extension ID without necessarily changing token (or allow fresh pair)
  settingsApp.post('/extension-token/unpair', (c) => {
    const guard = assertLocalSensitiveRequest(c);
    if (!guard.ok) {
      return c.json({ error: guard.error, code: guard.code }, guard.status);
    }
    const result = unpairExtension(overrideDataDir);
    return c.json({ ok: true, ...result });
  });

  settingsApp.post('/reset-seed', (c) => {
    const summary = seedDatabase(db, { forceReset: true });
    return c.json({ ok: true, summary });
  });

  return { healthApp, settingsApp };
}
