import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { cors } from 'hono/cors';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_CLIENT_DIR = path.resolve(__dirname, '../dist/client');

export function createApp(): Hono {
  const app = new Hono();

  app.use('/api/*', cors());

  app.get('/api/health', (c) => {
    return c.json({
      ok: true,
      service: 'flowforge-studio',
      version: '1.0.0',
      nodeVersion: process.version,
      timestamp: new Date().toISOString(),
    });
  });

  if (fs.existsSync(DIST_CLIENT_DIR)) {
    app.use('/*', serveStatic({ root: './dist/client' }));
    app.get('*', (c) => {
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
