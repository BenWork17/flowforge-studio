import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import archiver from 'archiver';
import { PRICING_2026 } from '@shared/index';
import { resolveDataPaths } from '../db/client';
import { sanitizeSlug } from './ffmpeg-service';

// ============================================================================
// Windows-Safe Watch-Folder Helpers (filters .crdownload/.part/.tmp + 750ms debounce)
// ============================================================================

const IGNORED_TEMP_EXTENSIONS = ['.crdownload', '.part', '.tmp', '.partial', '.opdownload', '.download'];
const ACCEPTED_MEDIA_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.png', '.jpg', '.jpeg']);

export function isIgnoredTempDownload(filename: string): boolean {
  const lower = path.basename(filename).toLowerCase();
  if (lower.startsWith('~$') || lower.startsWith('.')) return true;
  return IGNORED_TEMP_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function isAcceptedWatchMediaFile(filename: string): boolean {
  if (isIgnoredTempDownload(filename)) return false;
  const ext = path.extname(filename).toLowerCase();
  return ACCEPTED_MEDIA_EXTENSIONS.has(ext);
}

/**
 * Waits until file size stays stable across `debounceMs` (default 750ms) to avoid
 * ingesting half-written Chrome/Edge downloads on Windows.
 */
export async function waitForFileStability(
  filePath: string,
  debounceMs = 750,
  maxChecks = 6,
): Promise<{ stable: boolean; sizeBytes: number }> {
  if (!fs.existsSync(filePath)) {
    return { stable: false, sizeBytes: 0 };
  }
  let prevSize = fs.statSync(filePath).size;
  for (let i = 0; i < maxChecks; i++) {
    await new Promise((r) => setTimeout(r, debounceMs));
    if (!fs.existsSync(filePath)) {
      return { stable: false, sizeBytes: 0 };
    }
    const nextSize = fs.statSync(filePath).size;
    if (nextSize === prevSize && nextSize > 0) {
      return { stable: true, sizeBytes: nextSize };
    }
    prevSize = nextSize;
  }
  return { stable: false, sizeBytes: prevSize };
}

export interface WatchFolderItem {
  filename: string;
  filePath: string;
  sizeBytes: number;
  modifiedAt: string;
  accepted: boolean;
  ignoredReason: string | null;
}

export function scanWatchFolder(overrideDataDir?: string): {
  watchFolderPath: string;
  readyFiles: WatchFolderItem[];
  ignoredFiles: WatchFolderItem[];
} {
  const { watchFolderDir } = resolveDataPaths(overrideDataDir);
  const entries = fs.readdirSync(watchFolderDir, { withFileTypes: true });
  const readyFiles: WatchFolderItem[] = [];
  const ignoredFiles: WatchFolderItem[] = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const fullPath = path.join(watchFolderDir, entry.name);
    const stat = fs.statSync(fullPath);

    if (isIgnoredTempDownload(entry.name)) {
      ignoredFiles.push({
        filename: entry.name,
        filePath: fullPath,
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        accepted: false,
        ignoredReason: 'File tải dở của trình duyệt (.crdownload/.part/.tmp) — tự động bỏ qua.',
      });
      continue;
    }

    if (!isAcceptedWatchMediaFile(entry.name)) {
      ignoredFiles.push({
        filename: entry.name,
        filePath: fullPath,
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        accepted: false,
        ignoredReason: `Định dạng không hỗ trợ (${path.extname(entry.name) || 'no-ext'}).`,
      });
      continue;
    }

    readyFiles.push({
      filename: entry.name,
      filePath: fullPath,
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      accepted: true,
      ignoredReason: null,
    });
  }

  return {
    watchFolderPath: watchFolderDir,
    readyFiles,
    ignoredFiles,
  };
}

// ============================================================================
// FlowProductionPack.zip Builder (100% ToS-Safe Manual Bridge for flow.google.com)
// ============================================================================

export interface FlowPackBuildResult {
  zipPath: string;
  filename: string;
  sizeBytes: number;
  manifest: Record<string, unknown>;
}

export async function buildFlowProductionPackZip(
  db: DatabaseSync,
  runId: string,
  overrideDataDir?: string,
): Promise<FlowPackBuildResult> {
  const run = db
    .prepare('SELECT * FROM workflow_runs WHERE id = ?')
    .get(runId) as Record<string, unknown> | undefined;
  if (!run) {
    throw new Error(`Workflow run "${runId}" not found.`);
  }

  const workflow = db
    .prepare('SELECT * FROM workflows WHERE id = ?')
    .get(String(run.workflow_id)) as Record<string, unknown> | undefined;
  const episodeId = run.episode_id ? String(run.episode_id) : workflow?.episode_id ? String(workflow.episode_id) : null;
  const episode = episodeId
    ? (db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as Record<string, unknown> | undefined)
    : undefined;

  const shots = episodeId
    ? (db
        .prepare('SELECT * FROM shots WHERE episode_id = ? ORDER BY shot_index ASC')
        .all(episodeId) as Array<Record<string, unknown>>)
    : [];

  const bibleAssets = workflow?.channel_id
    ? (db
        .prepare(
          `SELECT ba.* FROM bible_assets ba
           JOIN visual_bibles vb ON vb.id = ba.bible_id
           WHERE vb.channel_id = ?`,
        )
        .all(String(workflow.channel_id)) as Array<Record<string, unknown>>)
    : [];

  const { artifactsDir, watchFolderDir } = resolveDataPaths(overrideDataDir);
  const packsDir = path.join(artifactsDir, 'packs');
  fs.mkdirSync(packsDir, { recursive: true });
  const filename = `FlowProductionPack_${sanitizeSlug(runId)}.zip`;
  const zipPath = path.join(packsDir, filename);

  const shotEntries = shots.map((s, idx) => {
    let dna: Record<string, unknown> = {};
    try {
      dna = JSON.parse(String(s.prompt_dna_json ?? '{}')) as Record<string, unknown>;
    } catch {
      dna = {};
    }
    return {
      index: idx + 1,
      shotId: String(s.id),
      shotCode: String(s.shot_code),
      operationMode: String(s.operation_mode),
      modelId: String(s.model_id),
      aspectRatio: String(s.aspect_ratio),
      resolution: String(s.resolution),
      durationSec: Number(s.duration_sec),
      cameraMovement: String(s.camera_movement),
      audioMode: String(s.audio_mode),
      compiledPrompt: String(dna.compiledPrompt ?? ''),
    };
  });

  const manifest = {
    schemaVersion: 'flowforge.pack.v1',
    generatedAt: new Date().toISOString(),
    runId,
    workflowId: String(run.workflow_id),
    workflowName: String(workflow?.name ?? 'FlowForge Workflow'),
    caseId: String(run.case_id),
    episodeId,
    episodeTitle: episode ? String(episode.title) : null,
    googleFlowUrl: 'https://flow.google.com',
    watchFolderPath: watchFolderDir,
    refCeilings: {
      veoMaxRefs: PRICING_2026.vertexAiGa.maxReferenceImages,
      omniMaxRefs: PRICING_2026.geminiDeveloperApi.maxReferenceImages,
    },
    vnVisibleWatermarkAdvisory: PRICING_2026.vnVisibleWatermarkWarning,
    shots: shotEntries,
    ingredients: bibleAssets.map((a) => ({
      id: String(a.id),
      name: String(a.name),
      assetType: String(a.asset_type),
      roleTag: String(a.role_tag),
      promptToken: String(a.prompt_token),
      hasLocalFile: Boolean(a.file_path && fs.existsSync(String(a.file_path))),
    })),
  };

  // Build UTF-8 BOM CSV for Excel/Google Sheets
  const csvEscape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csvHeader = [
    'shot_code',
    'operation_mode',
    'model_id',
    'aspect_ratio',
    'duration_sec',
    'camera_movement',
    'audio_mode',
    'compiled_prompt',
  ].join(',');
  const csvRows = shotEntries.map((s) =>
    [
      s.shotCode,
      s.operationMode,
      s.modelId,
      s.aspectRatio,
      s.durationSec,
      s.cameraMovement,
      s.audioMode,
      s.compiledPrompt,
    ]
      .map(csvEscape)
      .join(','),
  );
  const shotlistCsv = `\uFEFF${[csvHeader, ...csvRows].join('\r\n')}`;

  const instructionsVi = [
    `# Hướng Dẫn Dùng FlowProductionPack (${runId})`,
    '',
    '1. Mở Google Flow hợp pháp tại https://flow.google.com (KHÔNG dùng extension tự động click/móc cookie).',
    '2. Tải ảnh khóa trong thư mục `ingredients/` lên Ingredients-to-Video (tối đa 3 ảnh trên Veo 3.1 hoặc 6 ảnh trên Gemini Omni).',
    '3. Copy từng prompt từ thư mục `prompts/` hoặc file `shotlist.csv`.',
    `4. Sau khi tải clip kết xuất, thả file .mp4 vào Watch-Folder: \`${watchFolderDir}\` hoặc tải lên trực tiếp ở màn hình \`/bridge\`.`,
    `5. Cảnh báo Việt Nam: ${PRICING_2026.vnVisibleWatermarkWarning}`,
  ].join('\n');

  await new Promise<void>((resolve, reject) => {
    const output = fs.createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 6 } });

    output.on('close', () => resolve());
    archive.on('error', (err) => reject(err));
    archive.pipe(output);

    archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
    archive.append(shotlistCsv, { name: 'shotlist.csv' });
    archive.append(instructionsVi, { name: 'INSTRUCTIONS_VI.md' });

    if (shotEntries.length === 0) {
      archive.append('No shot rows attached yet; run Shot Director node first.\n', {
        name: 'prompts/README.txt',
      });
    } else {
      for (const s of shotEntries) {
        const promptFileBody = [
          `SHOT: ${s.shotCode}`,
          `MODE: ${s.operationMode} | MODEL: ${s.modelId} | AR: ${s.aspectRatio} | ${s.durationSec}s`,
          `CAMERA: ${s.cameraMovement} | AUDIO: ${s.audioMode}`,
          '---',
          s.compiledPrompt,
        ].join('\n');
        archive.append(promptFileBody, {
          name: `prompts/${sanitizeSlug(s.shotCode)}.txt`,
        });
      }
    }

    const ingredientNotes = bibleAssets
      .map((a) => `- [${a.asset_type}] ${a.name} (${a.role_tag}): ${a.prompt_token}`)
      .join('\n');
    archive.append(
      ingredientNotes || 'Chưa có ảnh khóa Visual Bible cục bộ; tạo hoặc cắt lưới Contact Sheet tại /bible.\n',
      { name: 'ingredients/README.txt' },
    );

    for (const a of bibleAssets) {
      const fp = String(a.file_path ?? '');
      if (fp && fs.existsSync(fp)) {
        const ext = path.extname(fp) || '.png';
        archive.file(fp, { name: `ingredients/${sanitizeSlug(String(a.name))}${ext}` });
      }
    }

    void archive.finalize();
  });

  const sizeBytes = fs.statSync(zipPath).size;
  return { zipPath, filename, sizeBytes, manifest };
}
