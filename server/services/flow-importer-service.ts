import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import yauzl from 'yauzl';
import type {
  AspectRatio,
  FlowFolderImportRequest,
  FlowImportResponse,
  FlowImportedClipSummary,
  Resolution,
  ShotPromptDna,
} from '@shared/index';
import { resolveDataPaths } from '../db/client';
import {
  ALLOWED_INGEST_MEDIA_EXTS,
  ExtensionSecurityError,
  MAX_INGEST_FILE_BYTES,
  TEMP_DOWNLOAD_EXTS,
  WINDOWS_RESERVED_DEVICE_RE,
  copyFileWithRetry,
  validateAllowedFolderPath,
  validateIngestFilePath,
} from './extension-security';
import {
  assertSafePathWithin,
  extractLastFrame,
  probeMedia,
  sanitizeSlug,
  toArtifactUrl,
} from './ffmpeg-service';

export const MAX_TAKEOUT_ZIP_BYTES = 250 * 1024 * 1024; // 250 MB multipart cap
export const MAX_ZIP_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024; // 1 GB actual streamed byte cap
export const MAX_ZIP_ENTRIES = 200;
export const MAX_IMPORT_CLIPS_PER_BATCH = 50;
export const MAX_IMPORT_BIBLE_IMAGES = 20;

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

interface ExtractedMetadataSidecar {
  prompt?: string;
  negativePrompt?: string;
  modelName?: string;
  cameraControls?: string;
  creationTime?: string;
  title?: string;
}

function deriveAspectRatio(width: number, height: number): AspectRatio {
  if (width <= 0 || height <= 0) return '16:9';
  const ratio = width / height;
  if (ratio < 0.85) return '9:16';
  if (ratio <= 1.15) return '1:1';
  return '16:9';
}

function deriveResolution(width: number, height: number): Resolution {
  const maxDim = Math.max(width, height);
  if (maxDim >= 2160) return '4k';
  if (maxDim >= 1080) return '1080p';
  if (maxDim >= 720) return '720p';
  return '360p';
}

function parseSidecarJson(rawText: string): ExtractedMetadataSidecar | null {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    const genParams = (parsed.generationParameters ??
      parsed.generation_parameters ??
      parsed.parameters ??
      {}) as Record<string, unknown>;

    const prompt =
      typeof genParams.prompt === 'string'
        ? genParams.prompt
        : typeof parsed.prompt === 'string'
          ? parsed.prompt
          : typeof parsed.compiledPrompt === 'string'
            ? parsed.compiledPrompt
            : typeof parsed.description === 'string'
              ? parsed.description
              : undefined;

    const negativePrompt =
      typeof genParams.negativePrompt === 'string'
        ? genParams.negativePrompt
        : typeof parsed.negativePrompt === 'string'
          ? parsed.negativePrompt
          : undefined;

    const modelName =
      typeof genParams.modelName === 'string'
        ? genParams.modelName
        : typeof parsed.modelName === 'string'
          ? parsed.modelName
          : undefined;

    const cameraControls =
      typeof genParams.cameraControls === 'string'
        ? genParams.cameraControls
        : typeof parsed.cameraControls === 'string'
          ? parsed.cameraControls
          : undefined;

    const creationTime =
      typeof parsed.creationTime === 'string'
        ? parsed.creationTime
        : typeof parsed.createdAt === 'string'
          ? parsed.createdAt
          : undefined;

    const title = typeof parsed.title === 'string' ? parsed.title : undefined;

    return { prompt, negativePrompt, modelName, cameraControls, creationTime, title };
  } catch {
    return null;
  }
}

function normalizeStem(filename: string): string {
  const base = path.basename(filename);
  const withoutExt = base.slice(0, base.length - path.extname(base).length);
  return withoutExt.replace(/_metadata$/i, '').toLowerCase();
}

function validateZipEntryFileName(entryName: string): void {
  if (!entryName || entryName.includes('\0')) {
    throw new ExtensionSecurityError(400, 'ZIP_SLIP_BLOCKED', 'Null or empty ZIP entry name rejected.');
  }
  if (entryName.includes('\\')) {
    throw new ExtensionSecurityError(
      400,
      'ZIP_SLIP_BLOCKED',
      `Backslash in ZIP entry "${entryName}" rejected.`,
    );
  }
  if (entryName.startsWith('/') || /^[A-Za-z]:/.test(entryName)) {
    throw new ExtensionSecurityError(
      400,
      'ZIP_SLIP_BLOCKED',
      `Absolute or drive-prefixed ZIP entry "${entryName}" rejected.`,
    );
  }
  if (entryName.includes(':')) {
    throw new ExtensionSecurityError(
      400,
      'ZIP_SLIP_BLOCKED',
      `Colon/NTFS ADS in ZIP entry "${entryName}" rejected.`,
    );
  }
  const segments = entryName.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '..' || seg === '.') {
      throw new ExtensionSecurityError(
        400,
        'ZIP_SLIP_BLOCKED',
        `Zip-Slip traversal segment "${seg}" in "${entryName}" rejected.`,
      );
    }
    if (WINDOWS_RESERVED_DEVICE_RE.test(seg)) {
      throw new ExtensionSecurityError(
        400,
        'ZIP_SLIP_BLOCKED',
        `Reserved Windows device name "${seg}" in ZIP entry rejected.`,
      );
    }
  }
}

function ensureTargetEpisodeAndScene(
  db: DatabaseSync,
  opts: {
    seriesId?: string;
    episodeId?: string;
    createNewEpisodeTitle?: string;
    defaultTitle: string;
  },
): { seriesId: string; bibleId: string | null; episodeId: string; episodeTitle: string; sceneId: string } {
  const now = new Date().toISOString();

  // If explicit episodeId exists, attach to it
  if (opts.episodeId) {
    const ep = db
      .prepare('SELECT id, series_id, title FROM episodes WHERE id = ?')
      .get(opts.episodeId) as { id: string; series_id: string; title: string } | undefined;
    if (ep) {
      const series = db
        .prepare('SELECT id, bible_id FROM series WHERE id = ?')
        .get(ep.series_id) as { id: string; bible_id: string | null } | undefined;
      let scene = db
        .prepare('SELECT id FROM scenes WHERE episode_id = ? ORDER BY scene_number ASC LIMIT 1')
        .get(ep.id) as { id?: string } | undefined;
      if (!scene?.id) {
        const sceneId = `scene_${crypto.randomUUID().slice(0, 10)}`;
        db.prepare(
          `INSERT INTO scenes (id, episode_id, scene_number, time_of_day, mood, summary, narration_text, duration_sec)
           VALUES (?, ?, 1, 'day', 'cinematic', 'Imported Google Flow scene', '', 30)`,
        ).run(sceneId, ep.id);
        scene = { id: sceneId };
      }
      return {
        seriesId: ep.series_id,
        bibleId: series?.bible_id ?? null,
        episodeId: ep.id,
        episodeTitle: ep.title,
        sceneId: scene.id!,
      };
    }
  }

  // Resolve target series
  let seriesRow = opts.seriesId
    ? (db.prepare('SELECT id, bible_id FROM series WHERE id = ?').get(opts.seriesId) as
        | { id: string; bible_id: string | null }
        | undefined)
    : undefined;
  if (!seriesRow) {
    seriesRow = db
      .prepare('SELECT id, bible_id FROM series ORDER BY created_at ASC LIMIT 1')
      .get() as { id: string; bible_id: string | null } | undefined;
  }
  if (!seriesRow) {
    throw new ExtensionSecurityError(400, 'NO_SERIES_AVAILABLE', 'No Series exists in database to import into.');
  }

  const maxEpRow = db
    .prepare('SELECT COALESCE(MAX(episode_number), 0) AS maxNum FROM episodes WHERE series_id = ?')
    .get(seriesRow.id) as { maxNum: number };
  const nextEpNum = maxEpRow.maxNum + 1;
  const episodeId = `ep_flow_${crypto.randomUUID().slice(0, 10)}`;
  const episodeTitle = opts.createNewEpisodeTitle?.trim() || opts.defaultTitle;

  const stateIn = {
    episodeNumber: Math.max(0, nextEpNum - 1),
    worldStateSummary: `Imported Google Flow project (${episodeTitle}).`,
    characters: [],
    activePlotThreads: [],
    continuityFacts: ['Imported from Google Flow media archive'],
    cliffhangerHook: '',
  };

  db.prepare(
    `INSERT INTO episodes (
      id, series_id, episode_number, title, hook_text, synopsis, script_text,
      thumbnail_title, status, state_in_json, state_out_json, hook_json,
      anti_slop_report_json, human_audit_log_json, master_video_path, srt_path,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, '', ?, '', ?, 'in_production', ?, NULL, NULL, NULL, '[]', NULL, NULL, ?, ?)`,
  ).run(
    episodeId,
    seriesRow.id,
    nextEpNum,
    episodeTitle,
    `Imported Google Flow clips for ${episodeTitle}`,
    episodeTitle.slice(0, 28).toUpperCase(),
    JSON.stringify(stateIn),
    now,
    now,
  );

  const sceneId = `scene_${crypto.randomUUID().slice(0, 10)}`;
  db.prepare(
    `INSERT INTO scenes (id, episode_id, scene_number, time_of_day, mood, summary, narration_text, duration_sec)
     VALUES (?, ?, 1, 'day', 'cinematic', ?, '', 30)`,
  ).run(sceneId, episodeId, `Imported Flow Scene (${episodeTitle})`);

  return {
    seriesId: seriesRow.id,
    bibleId: seriesRow.bible_id,
    episodeId,
    episodeTitle,
    sceneId,
  };
}

async function ingestMediaClipList(
  db: DatabaseSync,
  opts: {
    sourceType: 'takeout_zip' | 'upload_clips' | 'local_folder';
    seriesId?: string;
    episodeId?: string;
    createNewEpisodeTitle?: string;
    defaultTitle: string;
    videoSources: Array<{
      filename: string;
      sourcePathOrBuffer: string | Buffer;
      sidecar?: ExtractedMetadataSidecar | null;
    }>;
    imageSources?: Array<{
      filename: string;
      sourcePathOrBuffer: string | Buffer;
    }>;
    skippedFiles: Array<{ filename: string; reason: string }>;
    overrideDataDir?: string;
  },
): Promise<FlowImportResponse> {
  const { artifactsDir } = resolveDataPaths(opts.overrideDataDir);
  const target = ensureTargetEpisodeAndScene(db, {
    seriesId: opts.seriesId,
    episodeId: opts.episodeId,
    createNewEpisodeTitle: opts.createNewEpisodeTitle,
    defaultTitle: opts.defaultTitle,
  });

  const maxShotIdxRow = db
    .prepare('SELECT COALESCE(MAX(shot_index), -1) AS maxIdx FROM shots WHERE episode_id = ?')
    .get(target.episodeId) as { maxIdx: number };
  let nextShotIndex = maxShotIdxRow.maxIdx + 1;

  const takesDir = path.join(artifactsDir, 'takes', sanitizeSlug(target.episodeId));
  fs.mkdirSync(takesDir, { recursive: true });

  const importedClips: FlowImportedClipSummary[] = [];
  const skippedFiles = [...opts.skippedFiles];
  const now = new Date().toISOString();

  const limitedVideos = opts.videoSources.slice(0, MAX_IMPORT_CLIPS_PER_BATCH);
  if (opts.videoSources.length > MAX_IMPORT_CLIPS_PER_BATCH) {
    for (const extra of opts.videoSources.slice(MAX_IMPORT_CLIPS_PER_BATCH)) {
      skippedFiles.push({
        filename: extra.filename,
        reason: `Exceeded batch cap (${MAX_IMPORT_CLIPS_PER_BATCH} clips/batch).`,
      });
    }
  }

  for (const clip of limitedVideos) {
    const ext = path.extname(clip.filename).toLowerCase() || '.mp4';
    const shotCode = `FLOW-SH${String(nextShotIndex + 1).padStart(2, '0')}`;
    const stem = sanitizeSlug(path.basename(clip.filename, ext), shotCode);
    const destMp4 = path.join(takesDir, `${sanitizeSlug(shotCode)}_${stem}_${crypto.randomUUID().slice(0, 6)}${ext}`);
    const destLastFrame = path.join(
      takesDir,
      `${sanitizeSlug(shotCode)}_${stem}_last_frame_${crypto.randomUUID().slice(0, 6)}.png`,
    );

    try {
      if (typeof clip.sourcePathOrBuffer === 'string') {
        await copyFileWithRetry(clip.sourcePathOrBuffer, destMp4);
      } else {
        fs.writeFileSync(destMp4, clip.sourcePathOrBuffer);
      }

      const metrics = await probeMedia(destMp4);
      if (metrics.width <= 0 || metrics.durationSec <= 0) {
        fs.rmSync(destMp4, { force: true });
        skippedFiles.push({ filename: clip.filename, reason: 'Invalid or unreadable video stream (ffprobe).' });
        continue;
      }

      await extractLastFrame(destMp4, destLastFrame);
      const aspectRatio = deriveAspectRatio(metrics.width, metrics.height);
      const resolution = deriveResolution(metrics.width, metrics.height);
      const durationSec = Math.max(1, Math.min(15, Number(metrics.durationSec.toFixed(2))));

      const sidecar = clip.sidecar ?? null;
      const compiledPrompt =
        sidecar?.prompt?.trim() ||
        `Imported Google Flow clip (${path.basename(clip.filename)}) — ${aspectRatio} ${resolution}`;
      const promptHydrated = Boolean(sidecar?.prompt?.trim());

      const promptDna: ShotPromptDna = {
        subject: sidecar?.title || path.basename(clip.filename, ext),
        action: compiledPrompt,
        environment: 'Imported Google Flow scene',
        camera: 'dolly_in',
        lighting: 'Google Flow lighting',
        styleToken: sidecar?.modelName || 'Google Flow Import',
        audioDirective: metrics.hasAudio ? 'Embedded clip audio' : 'Silent video clip (add VO/BGM)',
        negativePrompt: sidecar?.negativePrompt || '',
        compiledPrompt,
        compiledAt: sidecar?.creationTime || now,
      };

      const shotId = `shot_${crypto.randomUUID().slice(0, 10)}`;
      const takeId = `take_${crypto.randomUUID().slice(0, 10)}`;

      db.prepare(
        `INSERT INTO shots (
          id, scene_id, episode_id, shot_code, shot_index, operation_mode, model_id,
          aspect_ratio, resolution, duration_sec, audio_mode, camera_movement,
          reference_asset_ids_json, start_frame_path, end_frame_path, extend_step_count,
          center_safe_framing, product_plate_locked, prompt_dna_json, status,
          selected_take_id, estimated_cost_usd, created_at
        ) VALUES (?, ?, ?, ?, ?, 'flow_scenebuilder', 'google-flow-ui-manual', ?, ?, ?, 'voiceover_first', 'dolly_in', '[]', NULL, NULL, 0, 1, 0, ?, 'qa_review', ?, 0, ?)`,
      ).run(
        shotId,
        target.sceneId,
        target.episodeId,
        shotCode,
        nextShotIndex,
        aspectRatio,
        resolution,
        durationSec,
        JSON.stringify(promptDna),
        takeId,
        now,
      );

      db.prepare(
        `INSERT INTO render_takes (
          id, shot_id, take_number, engine_track, model_id, resolution, duration_sec,
          file_path, last_frame_path, status, visible_watermark_risk,
          estimated_cost_usd, flow_credits_used, audit_report_json, created_at
        ) VALUES (?, ?, 1, 'flow_ui_bridge', 'google-flow-ui-manual', ?, ?, ?, ?, 'uploaded_inbox', 1, 0, 0, NULL, ?)`,
      ).run(takeId, shotId, resolution, metrics.durationSec, destMp4, destLastFrame, now);

      const videoUrl = toArtifactUrl(artifactsDir, destMp4);
      const lastFrameUrl = fs.existsSync(destLastFrame) ? toArtifactUrl(artifactsDir, destLastFrame) : null;

      importedClips.push({
        shotId,
        shotCode,
        takeId,
        filename: path.basename(clip.filename),
        videoUrl,
        lastFrameUrl,
        durationSec: metrics.durationSec,
        width: metrics.width,
        height: metrics.height,
        aspectRatio,
        promptHydrated,
        compiledPrompt,
      });
      nextShotIndex++;
    } catch (err) {
      try {
        if (fs.existsSync(destMp4)) fs.rmSync(destMp4, { force: true });
        if (fs.existsSync(destLastFrame)) fs.rmSync(destLastFrame, { force: true });
      } catch {
        // ignore cleanup
      }
      skippedFiles.push({
        filename: clip.filename,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Optional ingredient images -> bible_assets if series has a linked Visual Bible
  let importedBibleAssetsCount = 0;
  if (target.bibleId && opts.imageSources && opts.imageSources.length > 0) {
    const bibleDir = path.join(artifactsDir, 'bibles', sanitizeSlug(target.bibleId));
    fs.mkdirSync(bibleDir, { recursive: true });

    for (const img of opts.imageSources.slice(0, MAX_IMPORT_BIBLE_IMAGES)) {
      const ext = path.extname(img.filename).toLowerCase() || '.png';
      const safeName = `${sanitizeSlug(path.basename(img.filename, ext), 'ingredient')}_${crypto.randomUUID().slice(0, 6)}${ext}`;
      const destImg = path.join(bibleDir, safeName);
      try {
        if (typeof img.sourcePathOrBuffer === 'string') {
          await copyFileWithRetry(img.sourcePathOrBuffer, destImg);
        } else {
          fs.writeFileSync(destImg, img.sourcePathOrBuffer);
        }
        const previewUrl = toArtifactUrl(artifactsDir, destImg);
        db.prepare(
          `INSERT INTO bible_assets (
            id, bible_id, asset_type, name, role_tag, prompt_token,
            file_path, preview_url, grid_layout, parent_asset_id, lock_metadata_json, created_at
          ) VALUES (?, ?, 'style_plate', ?, 'FLOW_IMPORT', ?, ?, ?, 'none', NULL, '{}', ?)`,
        ).run(
          `asset_${crypto.randomUUID().slice(0, 10)}`,
          target.bibleId,
          path.basename(img.filename, ext),
          `Imported Google Flow ingredient (${path.basename(img.filename)})`,
          destImg,
          previewUrl,
          now,
        );
        importedBibleAssetsCount++;
      } catch {
        // Non-fatal for optional ingredient images
      }
    }
  }

  return {
    sourceType: opts.sourceType,
    seriesId: target.seriesId,
    episodeId: target.episodeId,
    episodeTitle: target.episodeTitle,
    sceneId: target.sceneId,
    importedClips,
    importedBibleAssetsCount,
    skippedFiles,
    totalClipsImported: importedClips.length,
  };
}

// ============================================================================
// 1. Streaming yauzl Google Flow Takeout ZIP Importer (Zip-Slip/Symlink/Bomb-Safe)
// ============================================================================

export async function importFlowTakeoutZip(
  db: DatabaseSync,
  opts: {
    zipBuffer: Buffer;
    filename: string;
    seriesId?: string;
    episodeId?: string;
    createNewEpisodeTitle?: string;
    overrideDataDir?: string;
  },
): Promise<FlowImportResponse> {
  if (opts.zipBuffer.byteLength === 0) {
    throw new ExtensionSecurityError(400, 'EMPTY_ZIP', 'Uploaded ZIP archive is empty.');
  }
  if (opts.zipBuffer.byteLength > MAX_TAKEOUT_ZIP_BYTES) {
    throw new ExtensionSecurityError(
      413,
      'ZIP_TOO_LARGE',
      `Takeout ZIP exceeds 250 MB upload cap (${Math.round(opts.zipBuffer.byteLength / (1024 * 1024))} MB). Unzip locally and use the Local Folder or multi-clip folder selector.`,
    );
  }

  const { importsDir } = resolveDataPaths(opts.overrideDataDir);
  const tempExtractDir = path.join(importsDir, `tmp_takeout_${crypto.randomUUID().slice(0, 12)}`);
  fs.mkdirSync(tempExtractDir, { recursive: true });

  const extractedVideos: Array<{ relName: string; fullPath: string }> = [];
  const extractedImages: Array<{ relName: string; fullPath: string }> = [];
  const extractedJsonFiles: Array<{ relName: string; fullPath: string }> = [];
  const skippedFiles: Array<{ filename: string; reason: string }> = [];

  try {
    await new Promise<void>((resolve, reject) => {
      yauzl.fromBuffer(opts.zipBuffer, { lazyEntries: true, decodeStrings: true }, (openErr, zipfile) => {
        if (openErr || !zipfile) {
          reject(
            new ExtensionSecurityError(
              400,
              'INVALID_ZIP',
              openErr ? `Invalid ZIP archive: ${openErr.message}` : 'Unable to open ZIP archive.',
            ),
          );
          return;
        }

        let entryCount = 0;
        let totalBytesWritten = 0;
        let settled = false;

        const fail = (err: Error) => {
          if (settled) return;
          settled = true;
          try {
            zipfile.close();
          } catch {
            // ignore
          }
          reject(err);
        };

        zipfile.on('error', (err) => {
          const isTraversal = /relative path|absolute path|invalid.*\.\.|drive/i.test(err.message);
          fail(
            new ExtensionSecurityError(
              400,
              isTraversal ? 'ZIP_SLIP_BLOCKED' : 'INVALID_ZIP',
              err.message,
            ),
          );
        });
        zipfile.on('end', () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        });

        zipfile.on('entry', (entry: yauzl.Entry) => {
          if (settled) return;
          entryCount++;
          if (entryCount > MAX_ZIP_ENTRIES) {
            fail(
              new ExtensionSecurityError(
                413,
                'ZIP_BOMB_BLOCKED',
                `ZIP archive exceeds maximum allowed entry count (${MAX_ZIP_ENTRIES}).`,
              ),
            );
            return;
          }

          // Check Unix symlink bit BEFORE anything else (externalFileAttributes upper 16 bits)
          const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
          if (unixMode === 0o120000) {
            fail(
              new ExtensionSecurityError(
                400,
                'ZIP_SYMLINK_BLOCKED',
                `Unix symlink entry "${entry.fileName}" is strictly forbidden in Takeout ZIP imports.`,
              ),
            );
            return;
          }

          try {
            validateZipEntryFileName(entry.fileName);
          } catch (secErr) {
            fail(secErr as Error);
            return;
          }

          // Skip directory entries
          if (entry.fileName.endsWith('/')) {
            zipfile.readEntry();
            return;
          }

          const ext = path.extname(entry.fileName).toLowerCase();
          const isVideo = ALLOWED_INGEST_MEDIA_EXTS.has(ext);
          const isImage = IMAGE_EXTS.has(ext);
          const isJson = ext === '.json';

          if (!isVideo && !isImage && !isJson) {
            skippedFiles.push({
              filename: entry.fileName,
              reason: `Skipped non-allowlisted extension "${ext || '(none)'}".`,
            });
            zipfile.readEntry();
            return;
          }

          let safeDestPath: string;
          try {
            safeDestPath = assertSafePathWithin(tempExtractDir, path.join(tempExtractDir, entry.fileName));
          } catch {
            fail(
              new ExtensionSecurityError(
                400,
                'ZIP_SLIP_BLOCKED',
                `Entry "${entry.fileName}" escaped extraction sandbox.`,
              ),
            );
            return;
          }

          fs.mkdirSync(path.dirname(safeDestPath), { recursive: true });

          zipfile.openReadStream(entry, (streamErr, readStream) => {
            if (streamErr || !readStream) {
              fail(
                new ExtensionSecurityError(
                  400,
                  'INVALID_ZIP',
                  streamErr ? streamErr.message : 'Unable to read ZIP entry stream.',
                ),
              );
              return;
            }

            const writeStream = fs.createWriteStream(safeDestPath);
            let aborted = false;

            readStream.on('data', (chunk: Buffer) => {
              if (aborted) return;
              totalBytesWritten += chunk.length;
              if (totalBytesWritten > MAX_ZIP_UNCOMPRESSED_BYTES) {
                aborted = true;
                readStream.destroy();
                writeStream.destroy();
                fail(
                  new ExtensionSecurityError(
                    413,
                    'ZIP_BOMB_BLOCKED',
                    'ZIP decompressed payload exceeded 1 GB safety limit (actual streamed bytes).',
                  ),
                );
              }
            });

            readStream.on('error', (err) => {
              if (aborted) return;
              aborted = true;
              writeStream.destroy();
              fail(new ExtensionSecurityError(400, 'INVALID_ZIP', err.message));
            });

            writeStream.on('error', (err) => {
              if (aborted) return;
              aborted = true;
              readStream.destroy();
              fail(err);
            });

            writeStream.on('finish', () => {
              if (aborted || settled) return;
              if (isVideo) {
                extractedVideos.push({ relName: entry.fileName, fullPath: safeDestPath });
              } else if (isImage) {
                extractedImages.push({ relName: entry.fileName, fullPath: safeDestPath });
              } else if (isJson) {
                extractedJsonFiles.push({ relName: entry.fileName, fullPath: safeDestPath });
              }
              zipfile.readEntry();
            });

            readStream.pipe(writeStream);
          });
        });

        zipfile.readEntry();
      });
    });

    // Hydrate project title, scenes timelineOrder, and per-clip metadata sidecars
    let projectTitleFromMeta: string | undefined;
    const timelineOrderMap = new Map<string, number>();
    const sidecarByStem = new Map<string, ExtractedMetadataSidecar>();

    for (const jf of extractedJsonFiles) {
      const base = path.basename(jf.relName).toLowerCase();
      let rawText = '';
      try {
        rawText = fs.readFileSync(jf.fullPath, 'utf-8');
      } catch {
        continue;
      }

      if (base === 'projects.json') {
        try {
          const parsed = JSON.parse(rawText) as Record<string, unknown> | Array<Record<string, unknown>>;
          const first = Array.isArray(parsed) ? parsed[0] : (Array.isArray(parsed.projects) ? (parsed.projects[0] as Record<string, unknown>) : parsed);
          if (first && typeof first.title === 'string' && first.title.trim()) {
            projectTitleFromMeta = first.title.trim();
          } else if (first && typeof first.name === 'string' && first.name.trim()) {
            projectTitleFromMeta = first.name.trim();
          }
        } catch {
          // ignore malformed projects.json
        }
        continue;
      }

      if (base === 'scenes.json') {
        try {
          const parsed = JSON.parse(rawText) as Record<string, unknown> | Array<Record<string, unknown>>;
          const list = Array.isArray(parsed)
            ? parsed
            : Array.isArray(parsed.scenes)
              ? (parsed.scenes as Array<Record<string, unknown>>)
              : [];
          list.forEach((scene, idx) => {
            const clipFile = String(scene.mediaFile ?? scene.filename ?? scene.clipName ?? '').trim();
            if (clipFile) {
              const order = Number(scene.timelineOrder ?? idx);
              timelineOrderMap.set(normalizeStem(clipFile), order);
            }
            const prompt = typeof scene.prompt === 'string' ? scene.prompt : undefined;
            if (clipFile && prompt) {
              sidecarByStem.set(normalizeStem(clipFile), { prompt, title: typeof scene.title === 'string' ? scene.title : undefined });
            }
          });
        } catch {
          // ignore malformed scenes.json
        }
        continue;
      }

      const sidecar = parseSidecarJson(rawText);
      if (sidecar) {
        sidecarByStem.set(normalizeStem(jf.relName), sidecar);
      }
    }

    extractedVideos.sort((a, b) => {
      const ordA = timelineOrderMap.get(normalizeStem(a.relName));
      const ordB = timelineOrderMap.get(normalizeStem(b.relName));
      if (ordA !== undefined && ordB !== undefined) return ordA - ordB;
      if (ordA !== undefined) return -1;
      if (ordB !== undefined) return 1;
      return a.relName.localeCompare(b.relName);
    });

    const fallbackTitle =
      projectTitleFromMeta ||
      `Google Flow Takeout (${path.basename(opts.filename, path.extname(opts.filename)) || 'Import'})`;

    return await ingestMediaClipList(db, {
      sourceType: 'takeout_zip',
      seriesId: opts.seriesId,
      episodeId: opts.episodeId,
      createNewEpisodeTitle: opts.createNewEpisodeTitle,
      defaultTitle: fallbackTitle,
      videoSources: extractedVideos.map((v) => ({
        filename: path.basename(v.relName),
        sourcePathOrBuffer: v.fullPath,
        sidecar: sidecarByStem.get(normalizeStem(v.relName)) ?? null,
      })),
      imageSources: extractedImages.map((img) => ({
        filename: path.basename(img.relName),
        sourcePathOrBuffer: img.fullPath,
      })),
      skippedFiles,
      overrideDataDir: opts.overrideDataDir,
    });
  } finally {
    try {
      fs.rmSync(tempExtractDir, { recursive: true, force: true });
    } catch {
      // ignore Windows temp cleanup timing
    }
  }
}

// ============================================================================
// 2. Multi-File / Browser webkitdirectory Clip Upload Importer
// ============================================================================

export async function importUploadedClips(
  db: DatabaseSync,
  opts: {
    files: Array<{ name: string; buffer: Buffer }>;
    seriesId?: string;
    episodeId?: string;
    createNewEpisodeTitle?: string;
    overrideDataDir?: string;
  },
): Promise<FlowImportResponse> {
  if (opts.files.length === 0) {
    throw new ExtensionSecurityError(400, 'NO_FILES_UPLOADED', 'No files provided in multipart upload.');
  }

  const sidecarByStem = new Map<string, ExtractedMetadataSidecar>();
  const videoSources: Array<{ name: string; buffer: Buffer }> = [];
  const imageSources: Array<{ filename: string; sourcePathOrBuffer: Buffer }> = [];
  const skippedFiles: Array<{ filename: string; reason: string }> = [];

  for (const file of opts.files) {
    const base = path.basename(file.name);
    if (file.buffer.byteLength > MAX_INGEST_FILE_BYTES) {
      throw new ExtensionSecurityError(
        413,
        'FILE_SIZE_INVALID',
        `Uploaded file "${base}" exceeds maximum ${Math.round(MAX_INGEST_FILE_BYTES / (1024 * 1024))} MB limit.`,
      );
    }
    const lower = base.toLowerCase();
    if (TEMP_DOWNLOAD_EXTS.some((t) => lower.endsWith(t))) {
      skippedFiles.push({ filename: base, reason: 'Temporary download file skipped.' });
      continue;
    }
    const ext = path.extname(lower);
    if (ext === '.json') {
      const parsed = parseSidecarJson(file.buffer.toString('utf-8'));
      if (parsed) {
        sidecarByStem.set(normalizeStem(base), parsed);
      }
    } else if (ALLOWED_INGEST_MEDIA_EXTS.has(ext)) {
      videoSources.push({ name: base, buffer: file.buffer });
    } else if (IMAGE_EXTS.has(ext)) {
      imageSources.push({ filename: base, sourcePathOrBuffer: file.buffer });
    } else {
      skippedFiles.push({ filename: base, reason: `Unsupported extension "${ext || '(none)'}".` });
    }
  }

  videoSources.sort((a, b) => a.name.localeCompare(b.name));

  return ingestMediaClipList(db, {
    sourceType: 'upload_clips',
    seriesId: opts.seriesId,
    episodeId: opts.episodeId,
    createNewEpisodeTitle: opts.createNewEpisodeTitle,
    defaultTitle: `Google Flow Clip Batch (${videoSources.length} clips)`,
    videoSources: videoSources.map((v) => ({
      filename: v.name,
      sourcePathOrBuffer: v.buffer,
      sidecar: sidecarByStem.get(normalizeStem(v.name)) ?? null,
    })),
    imageSources,
    skippedFiles,
    overrideDataDir: opts.overrideDataDir,
  });
}

// ============================================================================
// 3. Strictly Allowlisted Local Folder Importer
// ============================================================================

export async function importLocalFolder(
  db: DatabaseSync,
  opts: FlowFolderImportRequest & { overrideDataDir?: string },
): Promise<FlowImportResponse> {
  const realFolder = validateAllowedFolderPath(opts.folderPath, opts.overrideDataDir);
  const entries = fs.readdirSync(realFolder, { withFileTypes: true });

  const sidecarByStem = new Map<string, ExtractedMetadataSidecar>();
  const videoCandidates: Array<{ filename: string; fullPath: string }> = [];
  const imageCandidates: Array<{ filename: string; sourcePathOrBuffer: string }> = [];
  const skippedFiles: Array<{ filename: string; reason: string }> = [];

  for (const entry of entries) {
    const candidatePath = path.join(realFolder, entry.name);
    let lstat: fs.Stats;
    try {
      lstat = fs.lstatSync(candidatePath);
    } catch {
      continue;
    }
    if (lstat.isSymbolicLink() || !lstat.isFile()) {
      if (lstat.isSymbolicLink()) {
        skippedFiles.push({ filename: entry.name, reason: 'Symbolic link skipped.' });
      }
      continue;
    }

    const lower = entry.name.toLowerCase();
    if (TEMP_DOWNLOAD_EXTS.some((t) => lower.endsWith(t))) {
      skippedFiles.push({ filename: entry.name, reason: 'Incomplete browser download skipped.' });
      continue;
    }

    const ext = path.extname(lower);
    if (ext === '.json') {
      try {
        const parsed = parseSidecarJson(fs.readFileSync(candidatePath, 'utf-8'));
        if (parsed) {
          sidecarByStem.set(normalizeStem(entry.name), parsed);
        }
      } catch {
        // ignore unreadable JSON
      }
    } else if (ALLOWED_INGEST_MEDIA_EXTS.has(ext)) {
      try {
        const validated = validateIngestFilePath(candidatePath, opts.overrideDataDir);
        videoCandidates.push({ filename: entry.name, fullPath: validated.realPath });
      } catch (err) {
        skippedFiles.push({
          filename: entry.name,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    } else if (IMAGE_EXTS.has(ext)) {
      imageCandidates.push({ filename: entry.name, sourcePathOrBuffer: candidatePath });
    }
  }

  videoCandidates.sort((a, b) => a.filename.localeCompare(b.filename));

  return ingestMediaClipList(db, {
    sourceType: 'local_folder',
    seriesId: opts.seriesId,
    episodeId: opts.episodeId,
    createNewEpisodeTitle: opts.createNewEpisodeTitle,
    defaultTitle: `Flow Local Folder (${path.basename(realFolder)})`,
    videoSources: videoCandidates.map((v) => ({
      filename: v.filename,
      sourcePathOrBuffer: v.fullPath,
      sidecar: sidecarByStem.get(normalizeStem(v.filename)) ?? null,
    })),
    imageSources: imageCandidates,
    skippedFiles,
    overrideDataDir: opts.overrideDataDir,
  });
}
