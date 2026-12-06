import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { resolveDataPaths } from '../db/client';
import { assertSafePathWithin } from '../services/ffmpeg-service';

const MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.srt': 'text/plain; charset=utf-8',
  '.ass': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ps1': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.zip': 'application/zip',
};

/**
 * Wraps a non-blocking `fs.createReadStream` into a Web `ReadableStream`
 * and guarantees file descriptor destruction on abort/cancel (Windows-safe).
 */
function createFileWebStream(
  filePath: string,
  opts?: { start?: number; end?: number },
): ReadableStream<Uint8Array> {
  let nodeStream: fs.ReadStream | null = null;
  let closed = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream = fs.createReadStream(filePath, opts);
      nodeStream.on('data', (chunk) => {
        if (closed) return;
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        try {
          controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
        } catch {
          closed = true;
          nodeStream?.destroy();
        }
      });
      nodeStream.on('end', () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          nodeStream?.destroy();
        }
      });
      nodeStream.on('error', (err) => {
        if (closed) return;
        closed = true;
        try {
          controller.error(err);
        } catch {
          nodeStream?.destroy();
        }
      });
    },
    cancel() {
      closed = true;
      if (nodeStream && !nodeStream.destroyed) {
        nodeStream.destroy();
      }
    },
  });
}

/**
 * Safely streams local artifacts under `data/artifacts/` with:
 * - Strict path-traversal protection (`assertSafePathWithin`)
 * - Non-blocking `fs.createReadStream` (Web `ReadableStream`) for audio/video/subtitles
 * - Full HTTP `Range` (206 Partial Content) support for HTML5 `<video>` & `<audio>` seeking
 */
export function createArtifactsRoute(overrideDataDir?: string): Hono {
  const app = new Hono();

  app.get('/*', (c) => {
    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const wildcard = c.req.path.replace(/^\/api\/(artifacts|media)\/?/, '');

    let decoded: string;
    try {
      decoded = decodeURIComponent(wildcard);
    } catch {
      return c.json({ error: 'Malformed artifact path encoding' }, 400);
    }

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
        if (stat.size === 0) {
          return new Response(null, {
            status: 416,
            headers: { 'Content-Range': 'bytes */0' },
          });
        }
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : stat.size - 1;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= stat.size || start > end) {
          return new Response(null, {
            status: 416,
            headers: { 'Content-Range': `bytes */${stat.size}` },
          });
        }
        const chunkSize = end - start + 1;
        const stream = createFileWebStream(safeFilePath, { start, end });
        return new Response(stream, {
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

    if (stat.size === 0) {
      return new Response(new Uint8Array(0), {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Length': '0',
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-cache',
        },
      });
    }

    const stream = createFileWebStream(safeFilePath);
    return new Response(stream, {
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
