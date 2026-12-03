import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import {
  CreateBibleAssetRequestSchema,
  PRICING_2026,
  SliceGridRequestSchema,
  type BibleAsset,
} from '@shared/index';
import { resolveDataPaths } from '../db/client';
import {
  generateDemoContactSheetGrid,
  sanitizeSlug,
  sliceContactSheetGrid,
  toArtifactUrl,
} from '../services/ffmpeg-service';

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

export function createBibleRoutes(db: DatabaseSync, overrideDataDir?: string): {
  biblesApp: Hono;
  bibleAliasApp: Hono;
} {
  const biblesApp = new Hono();
  const bibleAliasApp = new Hono();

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

  // ---- Update Visual Bible ----
  biblesApp.patch('/:id', async (c) => {
    const bibleId = c.req.param('id');
    const existing = db.prepare('SELECT * FROM visual_bibles WHERE id = ?').get(bibleId);
    if (!existing) {
      return c.json({ error: `Visual Bible "${bibleId}" not found.` }, 404);
    }
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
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
      typeof body.name === 'string' ? body.name : null,
      typeof body.styleToken === 'string' ? body.styleToken : null,
      typeof body.lightingLock === 'string' ? body.lightingLock : null,
      Array.isArray(body.colorPalette) ? JSON.stringify(body.colorPalette) : null,
      typeof body.lensGrammar === 'string' ? body.lensGrammar : null,
      typeof body.audioTheme === 'string' ? body.audioTheme : null,
      typeof body.negativePromptGlobal === 'string' ? body.negativePromptGlobal : null,
      now,
      bibleId,
    );

    const updated = db.prepare('SELECT * FROM visual_bibles WHERE id = ?').get(bibleId) as Record<string, unknown>;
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

  const handleUploadAssetImage = async (
    assetId: string,
    file: File,
  ): Promise<{ status: 200 | 404; json: Record<string, unknown> }> => {
    const row = db.prepare('SELECT * FROM bible_assets WHERE id = ?').get(assetId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return { status: 404, json: { error: `Bible asset "${assetId}" not found.` } };
    }
    const { artifactsDir } = resolveDataPaths(overrideDataDir);
    const outDir = path.join(artifactsDir, 'bible', sanitizeSlug(String(row.bible_id)));
    fs.mkdirSync(outDir, { recursive: true });
    const ext = path.extname(file.name) || '.png';
    const outPath = path.join(outDir, `${sanitizeSlug(assetId)}_${Date.now()}${ext}`);
    fs.writeFileSync(outPath, Buffer.from(await file.arrayBuffer()));
    const previewUrl = toArtifactUrl(artifactsDir, outPath);

    db.prepare('UPDATE bible_assets SET file_path = ?, preview_url = ? WHERE id = ?').run(
      outPath,
      previewUrl,
      assetId,
    );
    const updated = db.prepare('SELECT * FROM bible_assets WHERE id = ?').get(assetId) as Record<string, unknown>;
    return { status: 200, json: { asset: mapBibleAssetRow(updated) } };
  };

  const handleDeleteAsset = (assetId: string) => {
    const info = db.prepare('DELETE FROM bible_assets WHERE id = ?').run(assetId);
    if (info.changes === 0) {
      return { status: 404 as const, json: { error: `Bible asset "${assetId}" not found.` } };
    }
    return { status: 200 as const, json: { deleted: true, id: assetId } };
  };

  // Mount under BOTH `/api/bibles/...` AND `/api/bible/...` for 100% FE compatibility
  for (const router of [biblesApp, bibleAliasApp]) {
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
