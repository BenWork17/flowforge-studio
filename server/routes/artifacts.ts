import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { resolveDataPaths } from '../db/client';
import { assertSafePathWithin } from '../services/ffmpeg-service';

const MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.srt': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ps1': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.zip': 'application/zip',
};

/**
 * Safely streams local artifacts under `data/artifacts/` with:
 * - Strict path-traversal protection (`assertSafePathWithin`)
 * - Full HTTP `Range` (206 Partial Content) support for HTML5 `<video controls>` seeking
 */
export function createArtifactsRoute(overrideDataDir?: string): Hono {
  const app = new Hono();

  app.get('/*', (c) => {
    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const wildcard = c.req.path.replace(/^\/api\/(artifacts|media)\/?/, '');
    const decoded = decodeURIComponent(wildcard);

    if (!decoded || decoded.includes('\0')) {
      return c.json({ error: 'Invalid artifact path' }, 400);
    }

    let safeFilePath: string;
    try {
      safeFilePath = assertSafePathWithin(artifactsDir, path.join(artifactsDir, decoded));
    } catch {
      return c.json({ error: 'Forbidden path traversal attempt' }, 403);
    }

    if (!fs.existsSync(safeFilePath) || !fs.statSync(safeFilePath).isFile()) {
      return c.json({ error: 'Artifact not found' }, 404);
    }

    const stat = fs.statSync(safeFilePath);
    const ext = path.extname(safeFilePath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    const rangeHeader = c.req.header('range');

    if (rangeHeader) {
      const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
      if (match) {
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : stat.size - 1;
        if (start >= stat.size || start > end) {
          return new Response(null, {
            status: 416,
            headers: { 'Content-Range': `bytes */${stat.size}` },
          });
        }
        const chunkSize = end - start + 1;
        const fd = fs.openSync(safeFilePath, 'r');
        const buf = Buffer.alloc(chunkSize);
        try {
          fs.readSync(fd, buf, 0, chunkSize, start);
        } finally {
          fs.closeSync(fd);
        }
        return new Response(buf, {
          status: 206,
          headers: {
            'Content-Type': contentType,
            'Content-Length': String(chunkSize),
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-cache',
          },
        });
      }
    }

    const fileBuf = fs.readFileSync(safeFilePath);
    return new Response(fileBuf, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(stat.size),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache',
      },
    });
  });

  return app;
}
