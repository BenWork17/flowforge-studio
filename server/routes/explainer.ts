import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import {
  AttachExplainerToShotRequestSchema,
  CreateExplainerProjectRequestSchema,
  GenerateExplainerRequestSchema,
  RenderPreviewRequestSchema,
  RenderStartRequestSchema,
  SubtitlePresetSchema,
  UpdateExplainerProjectRequestSchema,
  type SubtitlePreset,
} from '@shared/index';
import type { RunSseHub } from '../engine/sse-hub';
import {
  ExplainerRenderSessionManager,
  ExplainerServiceError,
  MAX_EXPLAINER_AUDIO_BYTES,
  MAX_EXPLAINER_CHUNK_BYTES,
  MAX_EXPLAINER_WEBM_BYTES,
  attachExplainerToEpisodeShot,
  buildStandaloneExplainerHtml,
  createExplainerProject,
  deleteExplainerProject,
  generateExplainerScript,
  getExplainerCatalog,
  getExplainerProject,
  listExplainerProjects,
  renderExplainerProjectPreview,
  saveExplainerAudioUpload,
  transcodeExplainerWebm,
  updateExplainerProject,
} from '../services/explainer-service';
import { sanitizeSlug } from '../services/ffmpeg-service';

function parseContentLength(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function createExplainerRoutes(
  db: DatabaseSync,
  sseHub?: RunSseHub,
  overrideDataDir?: string,
): Hono {
  const app = new Hono();
  // Isolate render sessions per app instance so parallel test suites never collide
  const renderManager = new ExplainerRenderSessionManager();

  // ==========================================================================
  // 1. Catalog & Project CRUD
  // ==========================================================================

  app.get('/catalog', (c) => {
    return c.json(getExplainerCatalog());
  });

  app.get('/projects', (c) => {
    return c.json({ projects: listExplainerProjects(db, overrideDataDir) });
  });

  app.post('/projects', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = CreateExplainerProjectRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid explainer project payload', details: parsed.error.flatten() }, 400);
    }
    try {
      const project = createExplainerProject(db, parsed.data, overrideDataDir);
      return c.json({ project }, 201);
    } catch (err) {
      if (err instanceof ExplainerServiceError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.get('/projects/:id', (c) => {
    const project = getExplainerProject(db, c.req.param('id'), overrideDataDir);
    if (!project) {
      return c.json({ error: `Explainer project "${c.req.param('id')}" not found.` }, 404);
    }
    return c.json({ project });
  });

  app.patch('/projects/:id', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = UpdateExplainerProjectRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid explainer update payload', details: parsed.error.flatten() }, 400);
    }
    try {
      const updated = updateExplainerProject(db, c.req.param('id'), parsed.data, overrideDataDir);
      if (!updated) {
        return c.json({ error: `Explainer project "${c.req.param('id')}" not found.` }, 404);
      }
      return c.json({ project: updated });
    } catch (err) {
      if (err instanceof ExplainerServiceError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete('/projects/:id', (c) => {
    const id = c.req.param('id');
    const deleted = deleteExplainerProject(db, id, overrideDataDir);
    if (!deleted) {
      return c.json({ error: `Explainer project "${id}" not found.` }, 404);
    }
    return c.json({ deleted: true, id });
  });

  // ==========================================================================
  // 2. AI Script-to-Explainer Generator (Gemini 3.8 Flash + Offline Smart Gen)
  // ==========================================================================

  app.post('/generate', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = GenerateExplainerRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid explainer generation request', details: parsed.error.flatten() }, 400);
    }
    try {
      const result = await generateExplainerScript(db, parsed.data, overrideDataDir);
      return c.json(result, parsed.data.createProject ? 201 : 200);
    } catch (err) {
      if (err instanceof ExplainerServiceError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  // ==========================================================================
  // 3. Streaming 60fps MJPEG Pipe Render Pipeline & WebM Transcode Fallback
  // ==========================================================================

  app.post('/render/start', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = RenderStartRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid render start payload', details: parsed.error.flatten() }, 400);
    }
    try {
      const session = renderManager.startSession(db, parsed.data, overrideDataDir);
      return c.json(session, 201);
    } catch (err) {
      if (err instanceof ExplainerServiceError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/render/transcode', async (c) => {
    const contentLen = parseContentLength(c.req.header('content-length'));
    if (contentLen !== null && contentLen > MAX_EXPLAINER_WEBM_BYTES + 2 * 1024 * 1024) {
      return c.json(
        {
          error: `WebM upload exceeds maximum allowed size (${Math.round(MAX_EXPLAINER_WEBM_BYTES / (1024 * 1024))}MB).`,
          code: 'FILE_TOO_LARGE',
        },
        413,
      );
    }

    try {
      const form = await c.req.formData();
      const fileEntry = form.get('file');
      if (!(fileEntry instanceof File)) {
        return c.json({ error: 'Missing multipart "file" field containing WebM recording.' }, 400);
      }
      if (fileEntry.size > MAX_EXPLAINER_WEBM_BYTES) {
        return c.json(
          {
            error: `WebM file exceeds maximum allowed size (${Math.round(MAX_EXPLAINER_WEBM_BYTES / (1024 * 1024))}MB).`,
            code: 'FILE_TOO_LARGE',
          },
          413,
        );
      }

      const rawWidth = Number(form.get('width') ?? 1280);
      const rawHeight = Number(form.get('height') ?? 720);
      const rawFps = Number(form.get('fps') ?? 60);
      const fps: 30 | 60 = rawFps === 30 ? 30 : 60;
      const projectId =
        typeof form.get('projectId') === 'string' && String(form.get('projectId')).trim()
          ? String(form.get('projectId')).trim()
          : undefined;
      const burnSubtitles = String(form.get('burnSubtitles') ?? 'false') === 'true';
      const subPresetParsed = SubtitlePresetSchema.safeParse(form.get('subtitlePreset'));
      const subtitlePreset: SubtitlePreset | undefined = subPresetParsed.success
        ? subPresetParsed.data
        : undefined;

      const buf = Buffer.from(await fileEntry.arrayBuffer());
      const result = await transcodeExplainerWebm(
        db,
        {
          fileBuffer: buf,
          projectId,
          width: Number.isFinite(rawWidth) ? rawWidth : 1280,
          height: Number.isFinite(rawHeight) ? rawHeight : 720,
          fps,
          burnSubtitles,
          subtitlePreset,
        },
        overrideDataDir,
      );

      return c.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof ExplainerServiceError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/render/:sessionId/chunk', async (c) => {
    const contentLen = parseContentLength(c.req.header('content-length'));
    if (contentLen !== null && contentLen > MAX_EXPLAINER_CHUNK_BYTES) {
      return c.json(
        {
          error: `Chunk exceeds maximum allowed size (${Math.round(MAX_EXPLAINER_CHUNK_BYTES / (1024 * 1024))}MB).`,
          code: 'CHUNK_TOO_LARGE',
        },
        413,
      );
    }

    try {
      const arrayBuf = await c.req.arrayBuffer();
      if (arrayBuf.byteLength > MAX_EXPLAINER_CHUNK_BYTES) {
        return c.json(
          {
            error: `Chunk exceeds maximum allowed size (${Math.round(MAX_EXPLAINER_CHUNK_BYTES / (1024 * 1024))}MB).`,
            code: 'CHUNK_TOO_LARGE',
          },
          413,
        );
      }
      const res = await renderManager.appendChunk(
        c.req.param('sessionId'),
        Buffer.from(arrayBuf),
      );
      return c.json({ ok: true, ...res });
    } catch (err) {
      if (err instanceof ExplainerServiceError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/render/:sessionId/finish', async (c) => {
    try {
      const result = await renderManager.finishSession(
        db,
        c.req.param('sessionId'),
        overrideDataDir,
      );
      return c.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof ExplainerServiceError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/render/:sessionId/abort', (c) => {
    const aborted = renderManager.abortSession(c.req.param('sessionId'));
    return c.json({ ok: true, aborted });
  });

  // ==========================================================================
  // 4. Project Audio Upload, Server-Side Preview, Hybrid Bridge & HTML Export
  // ==========================================================================

  app.post('/projects/:id/audio', async (c) => {
    const contentLen = parseContentLength(c.req.header('content-length'));
    if (contentLen !== null && contentLen > MAX_EXPLAINER_AUDIO_BYTES + 1024 * 1024) {
      return c.json({ error: 'Audio file exceeds 50MB limit.', code: 'AUDIO_TOO_LARGE' }, 413);
    }
    try {
      const form = await c.req.formData();
      const fileEntry = form.get('file');
      const kind = form.get('kind') === 'bgm' ? 'bgm' : 'voiceover';
      if (!(fileEntry instanceof File)) {
        return c.json({ error: 'Missing multipart "file" audio field.' }, 400);
      }
      const buf = Buffer.from(await fileEntry.arrayBuffer());
      const res = saveExplainerAudioUpload(
        db,
        c.req.param('id'),
        kind,
        buf,
        fileEntry.name || `${kind}.wav`,
        overrideDataDir,
      );
      return c.json({ ok: true, kind, ...res }, 201);
    } catch (err) {
      if (err instanceof ExplainerServiceError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post('/projects/:id/render-preview', async (c) => {
    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = RenderPreviewRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Invalid render-preview payload', details: parsed.error.flatten() }, 400);
    }
    try {
      const res = await renderExplainerProjectPreview(
        db,
        c.req.param('id'),
        parsed.data,
        overrideDataDir,
      );
      return c.json({ ok: true, ...res });
    } catch (err) {
      if (err instanceof ExplainerServiceError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.post('/projects/:id/attach-to-shot', async (c) => {
    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = AttachExplainerToShotRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: 'Invalid attach-to-shot payload', details: parsed.error.flatten() },
        400,
      );
    }
    try {
      const res = await attachExplainerToEpisodeShot(
        db,
        c.req.param('id'),
        parsed.data,
        sseHub,
        overrideDataDir,
      );
      return c.json(res, 201);
    } catch (err) {
      if (err instanceof ExplainerServiceError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.get('/projects/:id/export-html', (c) => {
    const project = getExplainerProject(db, c.req.param('id'), overrideDataDir);
    if (!project) {
      return c.json({ error: `Explainer project "${c.req.param('id')}" not found.` }, 404);
    }
    const html = buildStandaloneExplainerHtml(project);
    const filename = `${sanitizeSlug(project.title, 'explainer')}-explainer-60fps.html`;
    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  });

  return app;
}
