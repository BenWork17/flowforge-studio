import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import {
  CreateBibleAssetRequestSchema,
  CreateVisualBibleRequestSchema,
  PRICING_2026,
  SliceGridRequestSchema,
  UpdateBibleAssetRequestSchema,
  UpdateVisualBibleRequestSchema,
  type BibleAsset,
} from '@shared/index';
import { resolveDataPaths } from '../db/client';
import type { RunSseHub } from '../engine/sse-hub';
import {
  generateDemoContactSheetGrid,
  sanitizeSlug,
  sliceContactSheetGrid,
  toArtifactUrl,
  toArtifactUrlIfWithin,
} from '../services/ffmpeg-service';

const MAX_BIBLE_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/avif',
]);
const ALLOWED_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif']);
const MIME_TO_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
};

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mapBibleAssetRow(row: Record<string, unknown>): BibleAsset {
  return {
    id: String(row.id),
    bibleId: String(row.bible_id),
    assetType: String(row.asset_type) as BibleAsset['assetType'],
    name: String(row.name),
    roleTag: String(row.role_tag ?? ''),
    promptToken: String(row.prompt_token ?? ''),
    filePath: String(row.file_path ?? ''),
    previewUrl: String(row.preview_url ?? ''),
    gridLayout: String(row.grid_layout ?? 'none') as BibleAsset['gridLayout'],
    parentAssetId: row.parent_asset_id ? String(row.parent_asset_id) : null,
    lockMetadata: safeJson(row.lock_metadata_json, { colorHexes: [], packagingLocked: false }),
    createdAt: String(row.created_at),
  };
}

export function createBibleRoutes(
  db: DatabaseSync,
  overrideDataDir?: string,
  sseHub?: RunSseHub,
): {
  biblesApp: Hono;
  bibleAliasApp: Hono;
} {
  const biblesApp = new Hono();
  const bibleAliasApp = new Hono();

  const emitBibleQueueUpdate = (source: string, payload: Record<string, unknown> = {}) => {
    sseHub?.publishBridge({
      type: 'queue_updated',
      payload: { source, ...payload },
      timestamp: new Date().toISOString(),
    });
  };

  // ---- List all bibles with nested assets ----
  biblesApp.get('/', (c) => {
    const bibles = db
      .prepare('SELECT * FROM visual_bibles ORDER BY created_at ASC')
      .all() as Array<Record<string, unknown>>;
    const assets = db
      .prepare('SELECT * FROM bible_assets ORDER BY created_at ASC')
      .all() as Array<Record<string, unknown>>;

    return c.json({
      bibles: bibles.map((b) => {
        const bId = String(b.id);
        return {
          id: bId,
          channelId: String(b.channel_id),
          name: String(b.name),
          styleToken: String(b.style_token),
          lightingLock: String(b.lighting_lock ?? ''),
          colorPalette: safeJson<string[]>(b.color_palette_json, []),
          lensGrammar: String(b.lens_grammar ?? ''),
          audioTheme: String(b.audio_theme ?? ''),
          negativePromptGlobal: String(b.negative_prompt_global ?? ''),
          createdAt: String(b.created_at),
          updatedAt: String(b.updated_at),
          assets: assets.filter((a) => String(a.bible_id) === bId).map(mapBibleAssetRow),
        };
      }),
      refCeilings: {
        veoMaxRefs: PRICING_2026.vertexAiGa.maxReferenceImages,
        omniMaxRefs: PRICING_2026.geminiDeveloperApi.maxReferenceImages,
      },
    });
  });

  // ---- Create Visual Bible ----
  biblesApp.post('/', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = CreateVisualBibleRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid visual bible payload', details: parsed.error.flatten() }, 400);
    }

    const req = parsed.data;
    const channel = db.prepare('SELECT id FROM channels WHERE id = ?').get(req.channelId);
    if (!channel) {
      return c.json({ error: `Channel "${req.channelId}" not found.` }, 404);
    }

    const id = `bible_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO visual_bibles (
        id, channel_id, name, style_token, lighting_lock, color_palette_json,
        lens_grammar, audio_theme, negative_prompt_global, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      req.channelId,
      req.name.trim(),
      req.styleToken.trim(),
      req.lightingLock,
      JSON.stringify(req.colorPalette),
      req.lensGrammar,
      req.audioTheme,
      req.negativePromptGlobal,
      now,
      now,
    );

    const row = db.prepare('SELECT * FROM visual_bibles WHERE id = ?').get(id) as Record<string, unknown>;
    return c.json(
      {
        bible: {
          id: String(row.id),
          channelId: String(row.channel_id),
          name: String(row.name),
          styleToken: String(row.style_token),
          lightingLock: String(row.lighting_lock ?? ''),
          colorPalette: safeJson<string[]>(row.color_palette_json, []),
          lensGrammar: String(row.lens_grammar ?? ''),
          audioTheme: String(row.audio_theme ?? ''),
          negativePromptGlobal: String(row.negative_prompt_global ?? ''),
          createdAt: String(row.created_at),
          updatedAt: String(row.updated_at),
          assets: [],
        },
      },
      201,
    );
  });

  const safeUnlinkOwnedArtifacts = (filePaths: Array<string | null | undefined>) => {
    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const seen = new Set<string>();
    for (const raw of filePaths) {
      if (!raw || typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      if (!toArtifactUrlIfWithin(artifactsDir, trimmed)) continue;
      try {
        if (fs.existsSync(trimmed)) {
          fs.rmSync(trimmed, { force: true });
        }
      } catch {
        // best-effort disk cleanup
      }
    }
  };

  // ---- Delete Visual Bible ----
  biblesApp.delete('/:id', (c) => {
    const bibleId = c.req.param('id');
    const assetRows = db
      .prepare('SELECT file_path FROM bible_assets WHERE bible_id = ?')
      .all(bibleId) as Array<{ file_path?: string | null }>;

    const info = db.prepare('DELETE FROM visual_bibles WHERE id = ?').run(bibleId);
    if (info.changes === 0) {
      return c.json({ error: `Visual Bible "${bibleId}" not found.` }, 404);
    }

    safeUnlinkOwnedArtifacts(assetRows.map((r) => r.file_path));
    emitBibleQueueUpdate('bible_deleted', { bibleId });
    return c.json({ deleted: true, id: bibleId });
  });

  // ---- Update Visual Bible ----
  biblesApp.patch('/:id', async (c) => {
    const bibleId = c.req.param('id');
    const existing = db.prepare('SELECT * FROM visual_bibles WHERE id = ?').get(bibleId);
    if (!existing) {
      return c.json({ error: `Visual Bible "${bibleId}" not found.` }, 404);
    }
    const body = await c.req.json().catch(() => ({}));
    const parsed = UpdateVisualBibleRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid visual bible update payload', details: parsed.error.flatten() }, 400);
    }
    const req = parsed.data;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE visual_bibles
       SET name = COALESCE(?, name),
           style_token = COALESCE(?, style_token),
           lighting_lock = COALESCE(?, lighting_lock),
           color_palette_json = COALESCE(?, color_palette_json),
           lens_grammar = COALESCE(?, lens_grammar),
           audio_theme = COALESCE(?, audio_theme),
           negative_prompt_global = COALESCE(?, negative_prompt_global),
           updated_at = ?
       WHERE id = ?`,
    ).run(
      req.name !== undefined ? req.name.trim() : null,
      req.styleToken !== undefined ? req.styleToken.trim() : null,
      req.lightingLock ?? null,
      req.colorPalette !== undefined ? JSON.stringify(req.colorPalette) : null,
      req.lensGrammar ?? null,
      req.audioTheme ?? null,
      req.negativePromptGlobal ?? null,
      now,
      bibleId,
    );

    const updated = db.prepare('SELECT * FROM visual_bibles WHERE id = ?').get(bibleId) as Record<string, unknown>;
    emitBibleQueueUpdate('bible_updated', { bibleId });
    return c.json({
      bible: {
        id: String(updated.id),
        channelId: String(updated.channel_id),
        name: String(updated.name),
        styleToken: String(updated.style_token),
        lightingLock: String(updated.lighting_lock ?? ''),
        colorPalette: safeJson<string[]>(updated.color_palette_json, []),
        lensGrammar: String(updated.lens_grammar ?? ''),
        audioTheme: String(updated.audio_theme ?? ''),
        negativePromptGlobal: String(updated.negative_prompt_global ?? ''),
        createdAt: String(updated.created_at),
        updatedAt: String(updated.updated_at),
      },
    });
  });

  // ---- Create Asset under Visual Bible ----
  biblesApp.post('/:id/assets', async (c) => {
    const bibleId = c.req.param('id');
    const bible = db.prepare('SELECT id FROM visual_bibles WHERE id = ?').get(bibleId);
    if (!bible) {
      return c.json({ error: `Visual Bible "${bibleId}" not found.` }, 404);
    }
    const body = await c.req.json().catch(() => ({}));
    const parsed = CreateBibleAssetRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid bible asset payload', details: parsed.error.flatten() }, 400);
    }

    const req = parsed.data;
    const id = `asset_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const lockMetadata = {
      colorHexes: [],
      wardrobeLock: req.wardrobeLock,
      packagingLocked: req.packagingLocked || req.assetType === 'product_plate',
      brandLabelExactText: req.brandLabelExactText,
    };

    db.prepare(
      `INSERT INTO bible_assets (
        id, bible_id, asset_type, name, role_tag, prompt_token,
        file_path, preview_url, grid_layout, parent_asset_id, lock_metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, '', '', ?, NULL, ?, ?)`,
    ).run(
      id,
      bibleId,
      req.assetType,
      req.name,
      req.roleTag,
      req.promptToken,
      req.gridLayout,
      JSON.stringify(lockMetadata),
      now,
    );

    const row = db.prepare('SELECT * FROM bible_assets WHERE id = ?').get(id) as Record<string, unknown>;
    return c.json({ asset: mapBibleAssetRow(row) }, 201);
  });

  // ---- Shared handlers for Demo Grid, Slice Grid, Upload & Delete ----
  const handleDemoGridForAsset = async (
    assetId: string,
    gridLayout: '2x2' | '3x3',
  ): Promise<{ status: 200 | 404; json: Record<string, unknown> }> => {
    const row = db.prepare('SELECT * FROM bible_assets WHERE id = ?').get(assetId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return { status: 404, json: { error: `Bible asset "${assetId}" not found.` } };
    }

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const outDir = path.join(artifactsDir, 'bible', sanitizeSlug(String(row.bible_id)));
    const outPng = path.join(outDir, `${sanitizeSlug(assetId)}_${gridLayout}_sheet.png`);

    const grid = await generateDemoContactSheetGrid({
      outPngPath: outPng,
      gridLayout,
      subjectLabel: String(row.name),
    });

    const previewUrl = toArtifactUrl(artifactsDir, grid.gridPath);
    db.prepare(
      'UPDATE bible_assets SET file_path = ?, preview_url = ?, grid_layout = ? WHERE id = ?',
    ).run(grid.gridPath, previewUrl, gridLayout, assetId);

    const updated = db.prepare('SELECT * FROM bible_assets WHERE id = ?').get(assetId) as Record<string, unknown>;
    emitBibleQueueUpdate('bible_demo_grid', { assetId, bibleId: String(row.bible_id) });
    return {
      status: 200,
      json: {
        asset: mapBibleAssetRow(updated),
        width: grid.width,
        height: grid.height,
        tileCount: grid.tileCount,
      },
    };
  };

  const handleSliceGridForAsset = async (
    assetId: string,
    body: Record<string, unknown>,
  ): Promise<{ status: 200 | 400 | 404; json: Record<string, unknown> }> => {
    const row = db.prepare('SELECT * FROM bible_assets WHERE id = ?').get(assetId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return { status: 404, json: { error: `Bible asset "${assetId}" not found.` } };
    }

    const parsed = SliceGridRequestSchema.safeParse({
      gridLayout: body.gridLayout ?? (row.grid_layout === '3x3' ? '3x3' : '2x2'),
      tileLabels: body.tileLabels,
    });
    if (!parsed.success) {
      return { status: 400, json: { error: 'Invalid slice-grid options', details: parsed.error.flatten() } };
    }

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const bibleDir = path.join(artifactsDir, 'bible', sanitizeSlug(String(row.bible_id)));
    let sourcePath = String(row.file_path ?? '');

    // If the asset does not have an image file yet, generate a real FFmpeg demo contact sheet first!
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      const generated = await generateDemoContactSheetGrid({
        outPngPath: path.join(bibleDir, `${sanitizeSlug(assetId)}_${parsed.data.gridLayout}_sheet.png`),
        gridLayout: parsed.data.gridLayout,
        subjectLabel: String(row.name),
      });
      sourcePath = generated.gridPath;
      db.prepare(
        'UPDATE bible_assets SET file_path = ?, preview_url = ?, grid_layout = ? WHERE id = ?',
      ).run(sourcePath, toArtifactUrl(artifactsDir, sourcePath), parsed.data.gridLayout, assetId);
    }

    const tilesDir = path.join(bibleDir, `${sanitizeSlug(assetId)}_tiles`);
    const tiles = await sliceContactSheetGrid({
      sourceImagePath: sourcePath,
      outputDir: tilesDir,
      prefix: `${sanitizeSlug(String(row.name), 'tile')}_${parsed.data.gridLayout}`,
      gridLayout: parsed.data.gridLayout,
      tileLabels: parsed.data.tileLabels,
    });

    const now = new Date().toISOString();
    const insertTile = db.prepare(
      `INSERT INTO bible_assets (
        id, bible_id, asset_type, name, role_tag, prompt_token,
        file_path, preview_url, grid_layout, parent_asset_id, lock_metadata_json, created_at
      ) VALUES (?, ?, 'sliced_tile', ?, ?, ?, ?, ?, 'none', ?, ?, ?)`,
    );

    const createdTiles: BibleAsset[] = [];
    for (const tile of tiles) {
      const tileId = `tile_${crypto.randomUUID().slice(0, 8)}`;
      const tileUrl = toArtifactUrl(artifactsDir, tile.filePath);
      const meta = {
        colorHexes: [],
        packagingLocked: row.asset_type === 'product_plate',
        resolution: `${tile.width}x${tile.height}`,
        tileIndex: tile.index,
        tileLabel: tile.label,
      };
      insertTile.run(
        tileId,
        String(row.bible_id),
        `${String(row.name)} — ${tile.label}`,
        `TILE_${tile.index + 1}`,
        String(row.prompt_token ?? ''),
        tile.filePath,
        tileUrl,
        assetId,
        JSON.stringify(meta),
        now,
      );
      const tRow = db.prepare('SELECT * FROM bible_assets WHERE id = ?').get(tileId) as Record<string, unknown>;
      createdTiles.push(mapBibleAssetRow(tRow));
    }

    const parentRow = db.prepare('SELECT * FROM bible_assets WHERE id = ?').get(assetId) as Record<string, unknown>;
    emitBibleQueueUpdate('bible_slice_grid', { assetId, bibleId: String(row.bible_id), tileCount: createdTiles.length });
    return {
      status: 200,
      json: {
        parentAsset: mapBibleAssetRow(parentRow),
        slicedAssets: createdTiles,
        refCeilingWarning: `Đã cắt thành công ${createdTiles.length} ảnh PNG thật bằng FFmpeg crop. Lưu ý giới hạn reference: tối đa 3 ảnh trên Veo 3.1 (khóa 8s) và tối đa 6 ảnh trên Gemini Omni Flash.`,
        veoMaxRefs: 3,
        omniMaxRefs: 6,
      },
    };
  };

  const handleUpdateAsset = (
    assetId: string,
    body: unknown,
  ): { status: 200 | 400 | 404; json: Record<string, unknown> } => {
    const row = db.prepare('SELECT * FROM bible_assets WHERE id = ?').get(assetId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return { status: 404, json: { error: `Bible asset "${assetId}" not found.` } };
    }

    const parsed = UpdateBibleAssetRequestSchema.safeParse(body);
    if (!parsed.success) {
      return { status: 400, json: { error: 'Invalid bible asset update payload', details: parsed.error.flatten() } };
    }

    const req = parsed.data;
    const prevMeta = safeJson<Record<string, unknown>>(row.lock_metadata_json, {
      colorHexes: [],
      packagingLocked: false,
    });
    const nextMeta: Record<string, unknown> = {
      ...prevMeta,
      ...(req.wardrobeLock !== undefined ? { wardrobeLock: req.wardrobeLock } : {}),
      ...(req.packagingLocked !== undefined ? { packagingLocked: req.packagingLocked } : {}),
      ...(req.brandLabelExactText !== undefined ? { brandLabelExactText: req.brandLabelExactText } : {}),
    };

    db.prepare(
      `UPDATE bible_assets
       SET asset_type = COALESCE(?, asset_type),
           name = COALESCE(?, name),
           role_tag = COALESCE(?, role_tag),
           prompt_token = COALESCE(?, prompt_token),
           grid_layout = COALESCE(?, grid_layout),
           lock_metadata_json = ?
       WHERE id = ?`,
    ).run(
      req.assetType ?? null,
      req.name !== undefined ? req.name.trim() : null,
      req.roleTag !== undefined ? req.roleTag : null,
      req.promptToken !== undefined ? req.promptToken : null,
      req.gridLayout ?? null,
      JSON.stringify(nextMeta),
      assetId,
    );

    const updated = db.prepare('SELECT * FROM bible_assets WHERE id = ?').get(assetId) as Record<string, unknown>;
    emitBibleQueueUpdate('bible_asset_updated', { assetId, bibleId: String(row.bible_id) });
    return { status: 200, json: { asset: mapBibleAssetRow(updated) } };
  };

  const handleUploadAssetImage = async (
    assetId: string,
    file: File,
  ): Promise<{ status: 200 | 400 | 404 | 413; json: Record<string, unknown> }> => {
    const row = db.prepare('SELECT * FROM bible_assets WHERE id = ?').get(assetId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return { status: 404, json: { error: `Bible asset "${assetId}" not found.` } };
    }

    const rawMime = (file.type || '').trim().toLowerCase();
    const rawExt = path.extname(file.name || '').trim().toLowerCase();
    const isMimeAllowed = ALLOWED_IMAGE_MIME_TYPES.has(rawMime);
    const isExtAllowed = ALLOWED_IMAGE_EXTENSIONS.has(rawExt);

    if (rawMime && rawMime !== 'application/octet-stream' && !isMimeAllowed) {
      return {
        status: 400,
        json: {
          error: `Unsupported image MIME type "${rawMime}". Allowed: PNG, JPEG, WebP, GIF, AVIF.`,
          code: 'INVALID_IMAGE_MIME',
        },
      };
    }
    if (!isMimeAllowed && !isExtAllowed) {
      return {
        status: 400,
        json: {
          error: 'Only raster image files (.png, .jpg, .jpeg, .webp, .gif, .avif) are allowed.',
          code: 'INVALID_IMAGE_EXTENSION',
        },
      };
    }

    if (file.size > MAX_BIBLE_IMAGE_BYTES) {
      return {
        status: 413,
        json: {
          error: `Image file exceeds maximum 15 MB limit (${Math.round(file.size / (1024 * 1024))} MB).`,
          code: 'IMAGE_TOO_LARGE',
        },
      };
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.byteLength === 0) {
      return { status: 400, json: { error: 'Uploaded image file is empty.', code: 'EMPTY_IMAGE' } };
    }
    if (buffer.byteLength > MAX_BIBLE_IMAGE_BYTES) {
      return {
        status: 413,
        json: {
          error: 'Image file exceeds maximum 15 MB limit.',
          code: 'IMAGE_TOO_LARGE',
        },
      };
    }

    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const outDir = path.join(artifactsDir, 'bible', sanitizeSlug(String(row.bible_id)));
    fs.mkdirSync(outDir, { recursive: true });
    const safeExt = isExtAllowed ? rawExt : (MIME_TO_EXT[rawMime] ?? '.png');
    const outPath = path.join(outDir, `${sanitizeSlug(assetId)}_${Date.now()}${safeExt}`);
    fs.writeFileSync(outPath, buffer);
    const previewUrl = toArtifactUrl(artifactsDir, outPath);

    db.prepare('UPDATE bible_assets SET file_path = ?, preview_url = ? WHERE id = ?').run(
      outPath,
      previewUrl,
      assetId,
    );
    const updated = db.prepare('SELECT * FROM bible_assets WHERE id = ?').get(assetId) as Record<string, unknown>;
    emitBibleQueueUpdate('bible_asset_uploaded', {
      assetId,
      bibleId: String(row.bible_id),
      previewUrl,
    });
    return { status: 200, json: { asset: mapBibleAssetRow(updated) } };
  };

  const handleDeleteAsset = (assetId: string) => {
    const existing = db
      .prepare('SELECT file_path FROM bible_assets WHERE id = ?')
      .get(assetId) as { file_path?: string | null } | undefined;
    const info = db.prepare('DELETE FROM bible_assets WHERE id = ?').run(assetId);
    if (info.changes === 0) {
      return { status: 404 as const, json: { error: `Bible asset "${assetId}" not found.` } };
    }
    if (existing?.file_path) {
      const stillReferenced = db
        .prepare('SELECT 1 FROM bible_assets WHERE file_path = ? LIMIT 1')
        .get(existing.file_path);
      if (!stillReferenced) {
        safeUnlinkOwnedArtifacts([existing.file_path]);
      }
    }
    emitBibleQueueUpdate('bible_asset_deleted', { assetId });
    return { status: 200 as const, json: { deleted: true, id: assetId } };
  };

  // Mount under BOTH `/api/bibles/...` AND `/api/bible/...` for 100% FE compatibility
  for (const router of [biblesApp, bibleAliasApp]) {
    router.patch('/assets/:id', async (c) => {
      const body = await c.req.json().catch(() => ({}));
      const res = handleUpdateAsset(c.req.param('id'), body);
      return c.json(res.json, res.status);
    });
    router.post('/assets/:id/demo-grid', async (c) => {
      const assetId = c.req.param('id');
      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const layout = body.gridLayout === '3x3' ? '3x3' : '2x2';
      const demoRes = await handleDemoGridForAsset(assetId, layout);
      if (demoRes.status !== 200) {
        return c.json(demoRes.json, demoRes.status);
      }
      if (body.autoSlice === false) {
        return c.json(demoRes.json, 200);
      }
      const sliceRes = await handleSliceGridForAsset(assetId, {
        gridLayout: layout,
        tileLabels: body.tileLabels,
      });
      if (sliceRes.status !== 200) {
        return c.json(sliceRes.json, sliceRes.status);
      }
      return c.json({ ...demoRes.json, ...sliceRes.json }, 200);
    });

    router.post('/assets/:id/slice-grid', async (c) => {
      const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const res = await handleSliceGridForAsset(c.req.param('id'), body);
      return c.json(res.json, res.status);
    });

    router.post('/assets/:id/upload', async (c) => {
      const contentLen = Number(c.req.header('content-length') ?? 0);
      if (Number.isFinite(contentLen) && contentLen > MAX_BIBLE_IMAGE_BYTES + 1024 * 1024) {
        return c.json(
          {
            error: `Image upload exceeds maximum 15 MB limit (${Math.round(contentLen / (1024 * 1024))} MB).`,
            code: 'IMAGE_TOO_LARGE',
          },
          413,
        );
      }
      const formData = await c.req.formData();
      const file = formData.get('file');
      if (!(file instanceof File)) {
        return c.json({ error: 'Expected multipart form field "file".' }, 400);
      }
      const res = await handleUploadAssetImage(c.req.param('id'), file);
      return c.json(res.json, res.status);
    });

    router.delete('/assets/:id', (c) => {
      const res = handleDeleteAsset(c.req.param('id'));
      return c.json(res.json, res.status);
    });
  }

  // Also support `/api/bibles/:bibleId/contact-sheet/generate-test`
  biblesApp.post('/:bibleId/contact-sheet/generate-test', async (c) => {
    const bibleId = c.req.param('bibleId');
    const bible = db.prepare('SELECT id, name FROM visual_bibles WHERE id = ?').get(bibleId) as
      | { id: string; name: string }
      | undefined;
    if (!bible) {
      return c.json({ error: `Visual Bible "${bibleId}" not found.` }, 404);
    }
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const layout = body.gridLayout === '3x3' ? '3x3' : '2x2';
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : `${bible.name} Sheet ${layout}`;
    const assetId = `asset_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO bible_assets (
        id, bible_id, asset_type, name, role_tag, prompt_token,
        file_path, preview_url, grid_layout, parent_asset_id, lock_metadata_json, created_at
      ) VALUES (?, ?, 'contact_sheet', ?, 'CONTACT_SHEET', ?, '', '', ?, NULL, '{"colorHexes":[],"packagingLocked":false}', ?)`,
    ).run(assetId, bibleId, name, `Nano Banana 2.1 ${layout} turnaround contact sheet`, layout, now);

    const res = await handleDemoGridForAsset(assetId, layout);
    return c.json(res.json, res.status === 200 ? 201 : res.status);
  });

  return { biblesApp, bibleAliasApp };
}
