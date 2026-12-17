import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { getDb, loadSecrets, resolveDataPaths } from './db/client';
import { seedDatabase } from './db/seed';
import { createDefaultExecutorRegistry } from './engine/executors';
import { WorkflowRunner } from './engine/runner';
import { RunSseHub, globalSseHub } from './engine/sse-hub';
import { createAiRoutes } from './routes/ai';
import { createArtifactsRoute } from './routes/artifacts';
import { createBibleRoutes } from './routes/bibles';
import { createBridgeRoutes } from './routes/bridge';
import { createCasesRoutes } from './routes/cases';
import { createChannelSeriesEpisodeRoutes } from './routes/channels';
import { createDistributionRoutes } from './routes/distribution';
import { createExplainerRoutes } from './routes/explainer';
import { createRunsRoutes } from './routes/runs';
import { createHealthAndSettingsRoutes } from './routes/settings';
import { createWorkflowRoutes } from './routes/workflows';
import {
  createHostGuardMiddleware,
  createStrictCorsMiddleware,
} from './services/extension-security';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_CLIENT_DIR = path.resolve(__dirname, '../dist/client');

export interface CreateAppOptions {
  db?: DatabaseSync;
  dataDir?: string;
  sseHub?: RunSseHub;
  autoSeed?: boolean;
}

export function createApp(options?: CreateAppOptions): Hono {
  const dataDir = resolveDataPaths(options?.dataDir).dataDir;
  const db = options?.db ?? getDb(dataDir);
  // Load secrets first (generates 256-bit extensionPairingToken & reads persisted demoCleared flag)
  const secrets = loadSecrets(dataDir);
  if (options?.autoSeed !== false) {
    seedDatabase(db, { skipDemoSeed: secrets.demoCleared });
  }

  const sseHub = options?.sseHub ?? globalSseHub;
  const runner = new WorkflowRunner(db, createDefaultExecutorRegistry(), sseHub, dataDir);

  const app = new Hono();

  // Global Anti-DNS-Rebinding Loopback Host Guard + Strict Origin Allowlist (replaces wildcard cors())
  app.use('/api/*', createHostGuardMiddleware());
  app.use('/api/*', createStrictCorsMiddleware(dataDir));

  const { healthApp, settingsApp } = createHealthAndSettingsRoutes(db, dataDir, sseHub);
  const { channelsApp, seriesApp, episodesApp } = createChannelSeriesEpisodeRoutes(db, dataDir, sseHub);
  const { biblesApp, bibleAliasApp } = createBibleRoutes(db, dataDir, sseHub);
  const artifactsApp = createArtifactsRoute(dataDir);

  app.route('/api/health', healthApp);
  app.route('/api/settings', settingsApp);
  app.route('/api/cases', createCasesRoutes(db, dataDir));
  app.route('/api/ai', createAiRoutes(db, dataDir, { sseHub, runner }));
  app.route('/api/channels', channelsApp);
  app.route('/api/series', seriesApp);
  app.route('/api/episodes', episodesApp);
  app.route('/api/bibles', biblesApp);
  app.route('/api/bible', bibleAliasApp);
  app.route('/api/workflows', createWorkflowRoutes(db));
  app.route('/api/runs', createRunsRoutes(db, runner, sseHub, dataDir));
  app.route('/api/bridge', createBridgeRoutes(db, dataDir, runner, sseHub));
  app.route('/api/explainer', createExplainerRoutes(db, sseHub, dataDir));
  app.route('/api/distribution', createDistributionRoutes(db, dataDir));
  app.route('/api/artifacts', artifactsApp);
  app.route('/api/media', artifactsApp);

  app.onError((err, c) => {
    console.error('[flowforge-api] unhandled error:', err);
    return c.json(
      {
        error: err instanceof Error ? err.message : 'Internal server error',
      },
      500,
    );
  });

  if (fs.existsSync(DIST_CLIENT_DIR)) {
    app.use('/*', serveStatic({ root: './dist/client' }));
    app.get('*', (c) => {
      if (c.req.path.startsWith('/api/')) {
        return c.json({ error: 'API route not found' }, 404);
      }
      const indexHtml = fs.readFileSync(path.join(DIST_CLIENT_DIR, 'index.html'), 'utf-8');
      return c.html(indexHtml);
    });
  }

  return app;
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const port = Number(process.env.PORT ?? 3001);
  const hostname = process.env.HOST ?? '127.0.0.1';
  const app = createApp();
  serve({ fetch: app.fetch, port, hostname }, (info) => {
    console.log(`[flowforge-studio] Hono API server listening on http://${hostname}:${info.port}`);
  });
}
