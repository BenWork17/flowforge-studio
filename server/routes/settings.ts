import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { UpdateSettingsRequestSchema } from '@shared/index';
import {
  getMaskedSettings,
  isWalModeEnabled,
  loadSecrets,
  resolveDataPaths,
  saveSecrets,
} from '../db/client';
import { seedDatabase } from '../db/seed';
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

  // ALWAYS returns masked secrets — raw API keys are NEVER exposed over HTTP!
  settingsApp.get('/', (c) => {
    return c.json(getMaskedSettings(overrideDataDir));
  });

  settingsApp.put('/', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = UpdateSettingsRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid settings update', details: parsed.error.flatten() }, 400);
    }
    saveSecrets(parsed.data, overrideDataDir);
    return c.json(getMaskedSettings(overrideDataDir));
  });

  settingsApp.post('/reset-seed', (c) => {
    const summary = seedDatabase(db, { forceReset: true });
    return c.json({ ok: true, summary });
  });

  return { healthApp, settingsApp };
}
