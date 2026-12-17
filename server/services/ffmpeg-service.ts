import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  getExplainerStylePreset,
  type AspectRatio,
  type ExplainerProject,
  type ExplainerScene,
  type ExplainerStylePreset,
  type FfprobeMetrics,
  type SubtitlePreset,
} from '@shared/index';

const execFileAsync = promisify(execFile);

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_BUFFER_BYTES = 16 * 1024 * 1024;

// ============================================================================
// Security & Path Utilities (Zero Shell Interpolation, Traversal-Safe)
// ============================================================================

export function sanitizeSlug(input: string, fallback = 'item'): string {
  const cleaned = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function assertSafePathWithin(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const normBase = process.platform === 'win32' ? resolvedBase.toLowerCase() : resolvedBase;
  const normTarget = process.platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget;
  const rel = path.relative(normBase, normTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Security error: path "${targetPath}" escapes base directory "${resolvedBase}".`);
  }
  return resolvedTarget;
}

export function toArtifactUrl(artifactsDir: string, absoluteFilePath: string): string {
  const safePath = assertSafePathWithin(artifactsDir, absoluteFilePath);
  const relPosix = path.relative(path.resolve(artifactsDir), safePath).split(path.sep).join('/');
  return `/api/artifacts/${relPosix}`;
}

export function toArtifactUrlIfWithin(
  artifactsDir: string,
  filePath: string | null | undefined,
): string | null {
  if (!filePath || !filePath.trim()) return null;
  try {
    return toArtifactUrl(artifactsDir, filePath);
  } catch {
    return null;
  }
}

function resolveDrawtextFontPrefix(): string | null {
  const candidates = [
    'C:\\Windows\\Fonts\\arial.ttf',
    'C:\\Windows\\Fonts\\segoeui.ttf',
    'C:\\Windows\\Fonts\\tahoma.ttf',
    'C:\\Windows\\Fonts\\consola.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/System/Library/Fonts/Supplemental/Arial.ttf',
  ];
  for (const fontPath of candidates) {
    if (fs.existsSync(fontPath)) {
      const escaped = fontPath.replace(/\\/g, '/').replace(/:/g, '\\:');
      return `fontfile='${escaped}':`;
    }
  }
  return null;
}

function escapeDrawtext(text: string): string {
  // Keep ASCII-safe characters for Windows drawtext without fontconfig path surprises
  const safe = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9 _\-.:/()|]/g, ' ')
    .replace(/:/g, '\\:')
    .replace(/'/g, '')
    .trim()
    .slice(0, 60);
  return safe.length > 0 ? safe : 'FlowForge';
}

async function runBinary(
  binary: 'ffmpeg' | 'ffprobe',
  args: string[],
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync(binary, args, {
    timeout: timeoutMs,
    maxBuffer: MAX_BUFFER_BYTES,
    windowsHide: true,
  });
  return {
    stdout: String(stdout ?? ''),
    stderr: String(stderr ?? ''),
  };
}

// ============================================================================
// 1. Health & FFprobe Metadata Inspection
// ============================================================================

export async function checkFfmpegHealth(): Promise<{
  available: boolean;
  version: string | null;
}> {
  try {
    const { stdout } = await runBinary('ffmpeg', ['-version'], 10_000);
    const firstLine = stdout.split(/\r?\n/)[0]?.trim() ?? '';
    const match = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
    return {
      available: true,
      version: match ? match[1]! : firstLine || 'installed',
    };
  } catch {
    return { available: false, version: null };
  }
}

export async function probeMedia(filePath: string): Promise<FfprobeMetrics> {
  const stat = fs.statSync(filePath);
  const { stdout } = await runBinary(
    'ffprobe',
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    15_000,
  );
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string; size?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
    }>;
  };

  const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
  const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');

  let fps = 24;
  const rateStr = videoStream?.avg_frame_rate || videoStream?.r_frame_rate || '24/1';
  const [numStr, denStr] = rateStr.split('/');
  const num = Number(numStr);
  const den = Number(denStr ?? '1');
  if (Number.isFinite(num) && Number.isFinite(den) && den > 0 && num > 0) {
    fps = Math.round((num / den) * 100) / 100;
  }

  return {
    durationSec: Math.round(Number(parsed.format?.duration ?? 0) * 100) / 100,
    width: Number(videoStream?.width ?? 0),
    height: Number(videoStream?.height ?? 0),
    fps,
    hasAudio: Boolean(audioStream),
    codec: videoStream?.codec_name ?? 'unknown',
    fileSizeBytes: Number(parsed.format?.size ?? stat.size),
  };
}

// ============================================================================
// 2. Sample Clip Generator + Last-Frame Extraction
// ============================================================================

export function resolveDimensions(
  aspectRatio: AspectRatio,
  tier: '360p' | '720p' | '1080p' = '720p',
): { width: number; height: number } {
  if (aspectRatio === '9:16') {
    if (tier === '360p') return { width: 360, height: 640 };
    if (tier === '1080p') return { width: 1080, height: 1920 };
    return { width: 720, height: 1280 };
  }
  if (aspectRatio === '1:1') {
    if (tier === '360p') return { width: 360, height: 360 };
    if (tier === '1080p') return { width: 1080, height: 1080 };
    return { width: 720, height: 720 };
  }
  // 16:9
  if (tier === '360p') return { width: 640, height: 360 };
  if (tier === '1080p') return { width: 1920, height: 1080 };
  return { width: 1280, height: 720 };
}

export interface GenerateSampleTakeOptions {
  outPath: string;
  label: string;
  subLabel?: string;
  aspectRatio?: AspectRatio;
  resolutionTier?: '360p' | '720p' | '1080p';
  durationSec?: number;
  backgroundColor?: string;
  toneHz?: number;
  extractLastFramePath?: string;
}

export async function generateSampleTake(opts: GenerateSampleTakeOptions): Promise<{
  videoPath: string;
  lastFramePath: string | null;
  metrics: FfprobeMetrics;
  ffmpegArgs: string[];
}> {
  fs.mkdirSync(path.dirname(opts.outPath), { recursive: true });
  const { width, height } = resolveDimensions(
    opts.aspectRatio ?? '9:16',
    opts.resolutionTier ?? '360p',
  );
  const duration = Math.max(1, Math.min(15, opts.durationSec ?? 2.5));
  const bg = (opts.backgroundColor ?? '0x0f172a').replace(/[^0-9a-zA-Zx#]/g, '');
  const toneHz = Math.max(120, Math.min(1200, opts.toneHz ?? 440));
  const titleText = escapeDrawtext(opts.label);
  const subText = escapeDrawtext(opts.subLabel ?? 'FlowForge Local FFmpeg Sample');

  const fontPrefix = resolveDrawtextFontPrefix();
  const vfParts = [
    `drawbox=x=24:y=24:w=iw-48:h=ih-48:color=0x06b6d4@0.45:t=2`,
    `drawbox=x=0:y=ih*0.38:w=iw:h=110:color=0x020617@0.75:t=fill`,
  ];
  if (fontPrefix) {
    vfParts.push(
      `drawtext=${fontPrefix}text='${titleText}':fontcolor=white:fontsize=28:x=(w-text_w)/2:y=(h*0.42)`,
      `drawtext=${fontPrefix}text='${subText}':fontcolor=0x38bdf8:fontsize=16:x=(w-text_w)/2:y=(h*0.42)+40`,
    );
  }
  const vf = vfParts.join(',');

  const args = [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=${bg}:s=${width}x${height}:r=24:d=${duration}`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=${toneHz}:sample_rate=44100:duration=${duration}`,
    '-vf',
    vf,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '96k',
    '-movflags',
    '+faststart',
    opts.outPath,
  ];

  await runBinary('ffmpeg', args);

  let lastFramePath: string | null = null;
  if (opts.extractLastFramePath) {
    lastFramePath = await extractLastFrame(opts.outPath, opts.extractLastFramePath);
  }

  const metrics = await probeMedia(opts.outPath);
  return {
    videoPath: opts.outPath,
    lastFramePath,
    metrics,
    ffmpegArgs: args,
  };
}

export async function extractLastFrame(videoPath: string, outPngPath: string): Promise<string> {
  fs.mkdirSync(path.dirname(outPngPath), { recursive: true });
  try {
    await runBinary(
      'ffmpeg',
      ['-y', '-sseof', '-0.12', '-i', videoPath, '-fps_mode', 'vfr', '-update', '1', '-frames:v', '1', outPngPath],
      20_000,
    );
  } catch {
    // Fallback to frame 0 if clip is shorter than 0.12s
    await runBinary(
      'ffmpeg',
      ['-y', '-i', videoPath, '-fps_mode', 'vfr', '-update', '1', '-frames:v', '1', outPngPath],
      20_000,
    );
  }
  return outPngPath;
}

export interface ExtractedKeyframe {
  label: 'head' | 'mid' | 'tail';
  timeSec: number;
  path: string;
}

/**
 * Extracts 3 real PNG keyframes (`head`, `mid`, `tail`) across the active (optionally trimmed)
 * window of a take using FFmpeg 9.0.2 `-fps_mode vfr` (never `-vsync`).
 */
export async function extractThreeKeyframes(
  videoPath: string,
  outputDir: string,
  prefix: string,
  trimStartSec?: number,
  trimEndSec?: number | null,
): Promise<ExtractedKeyframe[]> {
  fs.mkdirSync(outputDir, { recursive: true });
  const meta = await probeMedia(videoPath);
  const sourceDur = Math.max(0.1, meta.durationSec || 1);
  const start = Math.max(0, Math.min(trimStartSec ?? 0, Math.max(0, sourceDur - 0.1)));
  const end =
    trimEndSec !== undefined && trimEndSec !== null && Number.isFinite(trimEndSec)
      ? Math.max(start + 0.1, Math.min(sourceDur, trimEndSec))
      : sourceDur;
  const dur = Math.max(0.1, end - start);

  const safeCeiling = Math.max(0, sourceDur - 0.04);
  const headSec = Math.max(0, Math.min(safeCeiling, start + Math.min(0.4, dur * 0.15)));
  const midSec = Math.max(0, Math.min(safeCeiling, start + dur * 0.5));
  const tailSec = Math.max(
    0,
    Math.min(safeCeiling, Math.max(start + 0.05, end - Math.min(0.35, dur * 0.12))),
  );

  const targets: Array<{ label: 'head' | 'mid' | 'tail'; timeSec: number }> = [
    { label: 'head', timeSec: Math.round(headSec * 1000) / 1000 },
    { label: 'mid', timeSec: Math.round(midSec * 1000) / 1000 },
    { label: 'tail', timeSec: Math.round(tailSec * 1000) / 1000 },
  ];

  const safePrefix = sanitizeSlug(prefix, 'take');
  const extracted: ExtractedKeyframe[] = [];

  for (const target of targets) {
    const outPath = path.join(outputDir, `${safePrefix}_kf_${target.label}.png`);
    let ok = false;
    try {
      await runBinary(
        'ffmpeg',
        [
          '-y',
          '-ss',
          target.timeSec.toFixed(3),
          '-i',
          videoPath,
          '-fps_mode',
          'vfr',
          '-frames:v',
          '1',
          '-update',
          '1',
          outPath,
        ],
        20_000,
      );
      ok = fs.existsSync(outPath) && fs.statSync(outPath).size > 0;
    } catch {
      ok = false;
    }

    if (!ok) {
      if (target.label === 'tail') {
        await extractLastFrame(videoPath, outPath);
      } else {
        await runBinary(
          'ffmpeg',
          ['-y', '-i', videoPath, '-fps_mode', 'vfr', '-frames:v', '1', '-update', '1', outPath],
          20_000,
        );
      }
    }

    extracted.push({
      label: target.label,
      timeSec: target.timeSec,
      path: outPath,
    });
  }

  return extracted;
}

/**
 * Extracts a clean `last_frame.png` positioned at `(trimEndSec ?? duration) - 0.08s`
 * (clamped safely `>= 0`) so Shot N+1 continuity is never poisoned by tail AI warp.
 */
export async function extractCleanLastFrame(
  videoPath: string,
  outputPngPath: string,
  trimEndSec?: number | null,
): Promise<string> {
  fs.mkdirSync(path.dirname(outputPngPath), { recursive: true });
  let targetSec = 0;
  try {
    const meta = await probeMedia(videoPath);
    const sourceDur = Math.max(0, meta.durationSec || 0);
    const effectiveEnd =
      trimEndSec !== undefined && trimEndSec !== null && Number.isFinite(trimEndSec)
        ? Math.min(sourceDur > 0 ? sourceDur : trimEndSec, trimEndSec)
        : sourceDur;
    targetSec = Math.max(0, effectiveEnd - 0.08);
  } catch {
    return extractLastFrame(videoPath, outputPngPath);
  }

  try {
    await runBinary(
      'ffmpeg',
      [
        '-y',
        '-ss',
        targetSec.toFixed(3),
        '-i',
        videoPath,
        '-fps_mode',
        'vfr',
        '-frames:v',
        '1',
        '-update',
        '1',
        outputPngPath,
      ],
      20_000,
    );
    if (fs.existsSync(outputPngPath) && fs.statSync(outputPngPath).size > 0) {
      return outputPngPath;
    }
  } catch {
    // Fall through to safe fallback
  }

  return extractLastFrame(videoPath, outputPngPath);
}

// ============================================================================
// 3. 2x2 / 3x3 Contact Sheet Builder & Local FFmpeg Auto Grid-Slicer
// ============================================================================

export async function generateDemoContactSheetGrid(opts: {
  outPngPath: string;
  gridLayout: '2x2' | '3x3';
  subjectLabel: string;
}): Promise<{ gridPath: string; width: number; height: number; tileCount: number }> {
  fs.mkdirSync(path.dirname(opts.outPngPath), { recursive: true });
  const cols = opts.gridLayout === '3x3' ? 3 : 2;
  const rows = cols;
  const tileW = opts.gridLayout === '3x3' ? 320 : 400;
  const tileH = tileW;
  const tileCount = cols * rows;

  const palette = [
    '0x0f172a',
    '0x1e293b',
    '0x164e63',
    '0x312e81',
    '0x3f1d38',
    '0x14532d',
    '0x451a03',
    '0x1e1b4b',
    '0x172554',
  ];
  const angleLabels =
    opts.gridLayout === '3x3'
      ? ['WIDE', 'FRONT', '3/4 LEFT', '3/4 RIGHT', 'CLOSE-UP', 'PROFILE', 'LOW ANGLE', 'DETAIL', 'BACK']
      : ['FRONT HERO', '3/4 LEFT', '3/4 RIGHT', 'CLOSE-UP DETAIL'];

  const args: string[] = ['-y'];
  const filterParts: string[] = [];
  const xstackInputs: string[] = [];
  const layoutEntries: string[] = [];
  const safeSubject = escapeDrawtext(opts.subjectLabel);

  const fontPrefix = resolveDrawtextFontPrefix();
  for (let i = 0; i < tileCount; i++) {
    const color = palette[i % palette.length]!;
    args.push('-f', 'lavfi', '-i', `color=c=${color}:s=${tileW}x${tileH}:d=1`);

    const tileText = escapeDrawtext(`${i + 1}. ${angleLabels[i] ?? `TILE ${i + 1}`}`);
    const tileFilter = fontPrefix
      ? `[${i}:v]drawbox=x=8:y=8:w=iw-16:h=ih-16:color=0x38bdf8@0.6:t=2,drawtext=${fontPrefix}text='${tileText}':fontcolor=white:fontsize=20:x=(w-text_w)/2:y=(h/2)-20,drawtext=${fontPrefix}text='${safeSubject}':fontcolor=0x94a3b8:fontsize=14:x=(w-text_w)/2:y=(h/2)+16[v${i}]`
      : `[${i}:v]drawbox=x=8:y=8:w=iw-16:h=ih-16:color=0x38bdf8@0.6:t=2[v${i}]`;
    filterParts.push(tileFilter);
    xstackInputs.push(`[v${i}]`);
    const r = Math.floor(i / cols);
    const c = i % cols;
    const xExpr = c === 0 ? '0' : `${c * tileW}`;
    const yExpr = r === 0 ? '0' : `${r * tileH}`;
    layoutEntries.push(`${xExpr}_${yExpr}`);
  }

  const filterComplex = `${filterParts.join(';')};${xstackInputs.join('')}xstack=inputs=${tileCount}:layout=${layoutEntries.join('|')}[out]`;
  args.push('-filter_complex', filterComplex, '-map', '[out]', '-frames:v', '1', opts.outPngPath);

  await runBinary('ffmpeg', args, 30_000);

  return {
    gridPath: opts.outPngPath,
    width: cols * tileW,
    height: rows * tileH,
    tileCount,
  };
}

export interface SlicedTileInfo {
  index: number;
  row: number;
  col: number;
  label: string;
  filePath: string;
  width: number;
  height: number;
}

export async function sliceContactSheetGrid(opts: {
  sourceImagePath: string;
  outputDir: string;
  prefix: string;
  gridLayout: '2x2' | '3x3';
  tileLabels?: string[];
}): Promise<SlicedTileInfo[]> {
  fs.mkdirSync(opts.outputDir, { recursive: true });
  const meta = await probeMedia(opts.sourceImagePath);
  if (meta.width <= 0 || meta.height <= 0) {
    throw new Error(`Invalid source contact sheet dimensions (${meta.width}x${meta.height}).`);
  }

  const cols = opts.gridLayout === '3x3' ? 3 : 2;
  const rows = cols;
  const tileW = Math.floor(meta.width / cols);
  const tileH = Math.floor(meta.height / rows);
  if (tileW < 16 || tileH < 16) {
    throw new Error(`Contact sheet too small to slice into ${opts.gridLayout} tiles.`);
  }

  const defaultLabels =
    opts.gridLayout === '3x3'
      ? ['Wide', 'Front', '3/4 Left', '3/4 Right', 'Close-Up', 'Profile', 'Low Angle', 'Detail', 'Back']
      : ['Front Hero', '3/4 Left', '3/4 Right', 'Close-Up Detail'];

  const safePrefix = sanitizeSlug(opts.prefix, 'sheet');
  const results: SlicedTileInfo[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const x = c * tileW;
      const y = r * tileH;
      const filePath = path.join(opts.outputDir, `${safePrefix}_tile_${idx + 1}.png`);
      await runBinary(
        'ffmpeg',
        ['-y', '-i', opts.sourceImagePath, '-vf', `crop=${tileW}:${tileH}:${x}:${y}`, '-frames:v', '1', filePath],
        20_000,
      );
      results.push({
        index: idx,
        row: r,
        col: c,
        label: opts.tileLabels?.[idx] ?? defaultLabels[idx] ?? `Tile ${idx + 1}`,
        filePath,
        width: tileW,
        height: tileH,
      });
    }
  }

  return results;
}

// ============================================================================
// 4. Local MP4 Scene-Cut Extractor (Module #14 — Real `gt(scene,0.35),showinfo`)
// ============================================================================

export interface LocalSceneCutResult {
  durationSec: number;
  sceneCutTimestampsSec: number[];
  averageShotLengthSec: number;
  pacingProfile: 'fast_hook' | 'balanced_doc' | 'cinematic_slow';
  shotBlueprints: Array<{
    index: number;
    startSec: number;
    endSec: number;
    durationSec: number;
    suggestedRole: string;
  }>;
}

export async function generateMultiSceneDemoVideo(outMp4Path: string): Promise<string> {
  fs.mkdirSync(path.dirname(outMp4Path), { recursive: true });
  // Create 4 sharply distinct visual segments (1.2s each = 4.8s total) so gt(scene,0.35) detects real cuts!
  const filter = [
    `color=c=0x09090b:s=640x360:r=24:d=1.2[v0]`,
    `testsrc=s=640x360:r=24:d=1.2[v1]`,
    `color=c=0xf59e0b:s=640x360:r=24:d=1.2[v2]`,
    `smptebars=s=640x360:r=24:d=1.2[v3]`,
    `[v0][v1][v2][v3]concat=n=4:v=1:a=0[vout]`,
    `sine=frequency=440:sample_rate=44100:duration=4.8[aout]`,
  ].join(';');

  await runBinary(
    'ffmpeg',
    [
      '-y',
      '-filter_complex',
      filter,
      '-map',
      '[vout]',
      '-map',
      '[aout]',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      outMp4Path,
    ],
    30_000,
  );
  return outMp4Path;
}

export async function extractLocalSceneCuts(
  videoPath: string,
  sceneThreshold = 0.35,
): Promise<LocalSceneCutResult> {
  const clampedThreshold = Math.max(0.1, Math.min(0.9, sceneThreshold));
  const metrics = await probeMedia(videoPath);
  const { stderr } = await runBinary(
    'ffmpeg',
    [
      '-i',
      videoPath,
      '-vf',
      `select='gt(scene,${clampedThreshold})',showinfo`,
      '-fps_mode',
      'vfr',
      '-f',
      'null',
      '-',
    ],
    45_000,
  );

  const timestamps: number[] = [];
  const regex = /pts_time:([\d.]+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(stderr)) !== null) {
    const val = Math.round(Number(match[1]) * 100) / 100;
    if (Number.isFinite(val) && val > 0.05 && val < metrics.durationSec - 0.05) {
      if (timestamps.length === 0 || val - timestamps[timestamps.length - 1]! >= 0.2) {
        timestamps.push(val);
      }
    }
  }

  const boundaries = [0, ...timestamps, Math.max(0.5, metrics.durationSec)];
  const roles = ['Hook Opening', 'Escalation Beat', 'Proof / Reveal', 'Payoff / Cliffhanger'];
  const shotBlueprints = [];

  for (let i = 0; i < boundaries.length - 1; i++) {
    const startSec = Math.round(boundaries[i]! * 100) / 100;
    const endSec = Math.round(boundaries[i + 1]! * 100) / 100;
    const dur = Math.max(0.1, Math.round((endSec - startSec) * 100) / 100);
    shotBlueprints.push({
      index: i + 1,
      startSec,
      endSec,
      durationSec: dur,
      suggestedRole: roles[i % roles.length]!,
    });
  }

  const avgShotLength =
    shotBlueprints.length > 0
      ? Math.round(
          (shotBlueprints.reduce((acc, s) => acc + s.durationSec, 0) / shotBlueprints.length) * 100,
        ) / 100
      : metrics.durationSec;

  const pacingProfile: LocalSceneCutResult['pacingProfile'] =
    avgShotLength <= 2.5 ? 'fast_hook' : avgShotLength <= 5.0 ? 'balanced_doc' : 'cinematic_slow';

  return {
    durationSec: metrics.durationSec,
    sceneCutTimestampsSec: timestamps,
    averageShotLengthSec: avgShotLength,
    pacingProfile,
    shotBlueprints,
  };
}

// ============================================================================
// 5. Deterministic Beat-Bar Grid (60/bpm × beatsPerBar) + EBU R128 RMS Drops
// ============================================================================

export interface BeatBarEntry {
  barIndex: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  isDropBar: boolean;
}

export function calculateBeatBarGrid(opts: {
  bpm: number;
  beatsPerBar?: number;
  durationSec: number;
}): {
  bpm: number;
  beatsPerBar: number;
  secondsPerBeat: number;
  secondsPerBar: number;
  bars: BeatBarEntry[];
} {
  const bpm = Math.max(60, Math.min(200, opts.bpm));
  const beatsPerBar = Math.max(2, Math.min(8, opts.beatsPerBar ?? 4));
  const secondsPerBeat = 60 / bpm;
  const secondsPerBar = secondsPerBeat * beatsPerBar;
  const bars: BeatBarEntry[] = [];

  let t = 0;
  let barIndex = 1;
  while (t < opts.durationSec - 0.05) {
    const end = Math.min(opts.durationSec, t + secondsPerBar);
    bars.push({
      barIndex,
      startSec: Math.round(t * 1000) / 1000,
      endSec: Math.round(end * 1000) / 1000,
      durationSec: Math.round((end - t) * 1000) / 1000,
      isDropBar: barIndex % 4 === 1 || barIndex % 8 === 5,
    });
    t = end;
    barIndex++;
  }

  return {
    bpm,
    beatsPerBar,
    secondsPerBeat: Math.round(secondsPerBeat * 1000) / 1000,
    secondsPerBar: Math.round(secondsPerBar * 1000) / 1000,
    bars,
  };
}

export async function analyzeAudioEnergyDrops(mediaPath: string): Promise<{
  integratedLufs: number | null;
  peakTimestampsSec: number[];
}> {
  const { stderr } = await runBinary(
    'ffmpeg',
    ['-i', mediaPath, '-af', 'ebur128=peak=true', '-f', 'null', '-'],
    30_000,
  );

  let integratedLufs: number | null = null;
  const summaryBlockMatch = stderr.match(
    /Integrated loudness:\s*\r?\n\s*I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/i,
  );
  if (summaryBlockMatch) {
    integratedLufs = Number(summaryBlockMatch[1]);
  } else {
    const allMatches = [...stderr.matchAll(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/g)];
    if (allMatches.length > 0) {
      integratedLufs = Number(allMatches[allMatches.length - 1]![1]);
    }
  }

  const peakTimestampsSec: number[] = [];
  const lineRegex = /t:\s*([\d.]+)\s+.*?M:\s*(-?\d+(?:\.\d+)?)/g;
  let m: RegExpExecArray | null;
  const samples: Array<{ t: number; m: number }> = [];
  while ((m = lineRegex.exec(stderr)) !== null) {
    const t = Number(m[1]);
    const loudness = Number(m[2]);
    if (Number.isFinite(t) && Number.isFinite(loudness)) {
      samples.push({ t, m: loudness });
    }
  }

  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1]!;
    const cur = samples[i]!;
    if (cur.m - prev.m >= 3.0 || (cur.m > -18 && i % 10 === 0)) {
      peakTimestampsSec.push(Math.round(cur.t * 100) / 100);
    }
  }

  return {
    integratedLufs,
    peakTimestampsSec: peakTimestampsSec.slice(0, 16),
  };
}

// ============================================================================
// 6. Multi-Mode Stitcher (Linear / Animatic / Cartesian UGC Matrix / Beat-Sync)
//    + Vietnamese SRT + PowerShell (.ps1) Fallback Generator
// ============================================================================

export interface SubtitleCue {
  startSec: number;
  endSec: number;
  text: string;
}

function formatSrtTime(totalSeconds: number): string {
  const ms = Math.max(0, Math.round(totalSeconds * 1000));
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  const seconds = Math.floor((ms % 60_000) / 1000);
  const millis = ms % 1000;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)},${pad3(millis)}`;
}

export function writeVietnameseSrt(cues: SubtitleCue[], outSrtPath: string): string {
  fs.mkdirSync(path.dirname(outSrtPath), { recursive: true });
  const content = cues
    .map((cue, idx) => {
      const normalizedText = cue.text.normalize('NFC').trim();
      return `${idx + 1}\n${formatSrtTime(cue.startSec)} --> ${formatSrtTime(cue.endSec)}\n${normalizedText}\n`;
    })
    .join('\n');
  fs.writeFileSync(outSrtPath, `\uFEFF${content}`, 'utf-8');
  return outSrtPath;
}

export interface AssSubtitleOptions {
  preset: SubtitlePreset;
  width: number;
  height: number;
  fontName?: string;
}

function formatAssTime(totalSeconds: number): string {
  const csTotal = Math.max(0, Math.round(totalSeconds * 100));
  const hours = Math.floor(csTotal / 360_000);
  const minutes = Math.floor((csTotal % 360_000) / 6_000);
  const seconds = Math.floor((csTotal % 6_000) / 100);
  const centis = csTotal % 100;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return `${hours}:${pad2(minutes)}:${pad2(seconds)}.${pad2(centis)}`;
}

function wrapSubtitleLine(text: string, maxCharsPerLine: number): string {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxCharsPerLine) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.join('\n');
}

function sanitizeAssCueText(rawText: string, maxCharsPerLine: number): string {
  const normalized = rawText
    .normalize('NFC')
    .replace(/[{}]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!normalized) return '';

  const wrapped = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (line.length > maxCharsPerLine ? wrapSubtitleLine(line, maxCharsPerLine) : line))
    .join('\n');

  return wrapped.replace(/\n/g, '\\N');
}

/**
 * Escapes a filesystem path for FFmpeg libass filter arguments on Windows & POSIX.
 */
export function escapeAssFilterPath(filePath: string): string {
  return path
    .resolve(filePath)
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

/**
 * Builds a UTF-8 BOM + NFC Vietnamese `.ass` subtitle script using `Segoe UI`
 * with sanitized `{}` override characters, `\N` line breaks, and preset margins/sizes
 * tuned for 9:16 portrait vs 16:9 widescreen video.
 */
export function buildVietnameseAssSubtitles(
  cues: SubtitleCue[],
  opts: AssSubtitleOptions,
): string {
  const width = Math.max(240, Math.round(opts.width));
  const height = Math.max(240, Math.round(opts.height));
  const isPortrait = height > width;
  const fontName = opts.fontName?.trim() || 'Segoe UI';
  const maxCharsPerLine = isPortrait ? 26 : 46;

  let fontSize: number;
  let bold: number;
  let primaryColour: string;
  let outlineColour: string;
  let backColour: string;
  let borderStyle: number;
  let outline: number;
  let shadow: number;
  let marginH: number;
  let marginV: number;

  if (opts.preset === 'cinema_16_9') {
    fontSize = Math.max(20, Math.round(isPortrait ? height * 0.036 : height * 0.048));
    bold = 0;
    primaryColour = '&H00F8FAFC';
    outlineColour = '&H0009090B';
    backColour = '&H64000000';
    borderStyle = 1;
    outline = Math.max(2, Math.round(fontSize * 0.06));
    shadow = Math.max(1, Math.round(fontSize * 0.03));
    marginH = Math.round(width * 0.08);
    marginV = Math.round(isPortrait ? height * 0.14 : height * 0.065);
  } else if (opts.preset === 'minimal') {
    fontSize = Math.max(18, Math.round(isPortrait ? height * 0.034 : height * 0.042));
    bold = 0;
    primaryColour = '&H00FFFFFF';
    outlineColour = '&H88000000';
    backColour = '&H88000000';
    borderStyle = 3;
    outline = Math.max(4, Math.round(fontSize * 0.16));
    shadow = 0;
    marginH = Math.round(width * 0.08);
    marginV = Math.round(isPortrait ? height * 0.15 : height * 0.06);
  } else {
    // tiktok_bold
    fontSize = Math.max(24, Math.round(isPortrait ? height * 0.044 : height * 0.056));
    bold = -1;
    primaryColour = '&H00FFFFFF';
    outlineColour = '&H00000000';
    backColour = '&H96000000';
    borderStyle = 1;
    outline = Math.max(3, Math.round(fontSize * 0.085));
    shadow = Math.max(1, Math.round(fontSize * 0.04));
    marginH = Math.round(width * 0.07);
    marginV = Math.round(isPortrait ? height * 0.18 : height * 0.09);
  }

  const header = [
    '[Script Info]',
    'Title: FlowForge Studio Vietnamese Subtitles',
    'ScriptType: v4.00+',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${fontName},${fontSize},${primaryColour},&H0000FFFF,${outlineColour},${backColour},${bold},0,0,0,100,100,0,0,${borderStyle},${outline},${shadow},2,${marginH},${marginH},${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const dialogues: string[] = [];
  for (const cue of cues) {
    const cleanText = sanitizeAssCueText(cue.text, maxCharsPerLine);
    if (!cleanText) continue;
    const startSec = Math.max(0, cue.startSec);
    const endSec = Math.max(startSec + 0.1, cue.endSec);
    dialogues.push(
      `Dialogue: 0,${formatAssTime(startSec)},${formatAssTime(endSec)},Default,,0,0,0,,${cleanText}`,
    );
  }

  return `\uFEFF${[...header, ...dialogues, ''].join('\n').normalize('NFC')}`;
}

export function writeVietnameseAss(
  cues: SubtitleCue[],
  opts: AssSubtitleOptions,
  outAssPath: string,
): string {
  fs.mkdirSync(path.dirname(outAssPath), { recursive: true });
  const assText = buildVietnameseAssSubtitles(cues, opts);
  fs.writeFileSync(outAssPath, assText, 'utf-8');
  return outAssPath;
}

export interface NleClipInput {
  path: string;
  trimStartSec?: number;
  trimEndSec?: number | null;
}

export interface RenderMasterNleOptions {
  clips: NleClipInput[];
  outputCleanPath: string;
  outputBurnedPath?: string | null;
  aspectRatio: AspectRatio;
  resolutionTier: '360p' | '720p' | '1080p';
  targetFps?: 24 | 30 | 60;
  crossfadeSec?: number;
  voiceoverPath?: string | null;
  bgmPath?: string | null;
  bgmVolumeDb?: number;
  duckBgm?: boolean;
  normalizeLoudness?: boolean;
  assSubtitlePath?: string | null;
}

export interface RenderMasterNleResult {
  cleanOutputPath: string;
  burnedOutputPath: string | null;
  metrics: FfprobeMetrics;
  burnedMetrics: FfprobeMetrics | null;
  integratedLufs: number | null;
  crossfadeApplied: boolean;
  clippedDurationsSec: number[];
  totalDurationSec: number;
  ffmpegArgs: string[];
  burnedFfmpegArgs: string[] | null;
}

/**
 * Full Local FFmpeg 9.0.2 NLE Finishing Engine:
 * - Respects `resolutionTier` (`720p`/`1080p` with `-preset medium -crf 19`; `360p` only when requested).
 * - Frame-accurate clip trimming (`trimStartSec`, `trimEndSec`), resolution/FPS/SAR/yuv420p normalization,
 *   and `anullsrc` stereo silence bed for video-only clips (NEVER sine beeps).
 * - Safe `xfade` + `acrossfade` ONLY when `crossfadeSec > 0` AND every trimmed clip `>= crossfadeSec * 2 + 0.25`.
 * - Optional Voiceover + BGM (`volume=${bgmVolumeDb}dB`, `sidechaincompress` ducking when BOTH VO & BGM exist)
 *   + `loudnorm=I=-14:TP=-1.5:LRA=11` + 44.1kHz resample.
 * - Optional UTF-8 Vietnamese `.ass` burn-in (`libass` + Windows fontsdir escaping) into `outputBurnedPath`.
 */
export async function renderMasterNle(
  opts: RenderMasterNleOptions,
): Promise<RenderMasterNleResult> {
  if (!opts.clips || opts.clips.length === 0) {
    throw new Error('renderMasterNle requires at least 1 input clip.');
  }

  fs.mkdirSync(path.dirname(opts.outputCleanPath), { recursive: true });
  if (opts.outputBurnedPath) {
    fs.mkdirSync(path.dirname(opts.outputBurnedPath), { recursive: true });
  }

  const { width, height } = resolveDimensions(opts.aspectRatio, opts.resolutionTier);
  const targetFps: 24 | 30 | 60 =
    opts.targetFps === 60 || opts.targetFps === 30 ? opts.targetFps : 24;
  const preset = opts.resolutionTier === '360p' ? 'fast' : 'medium';
  const crf = opts.resolutionTier === '360p' ? '23' : '19';

  const probedClips: Array<{
    path: string;
    trimStart: number;
    trimmedDur: number;
    hasAudio: boolean;
  }> = [];

  for (const clip of opts.clips) {
    if (!clip.path || !fs.existsSync(clip.path)) {
      throw new Error(`Input clip not found: "${clip.path}"`);
    }
    const meta = await probeMedia(clip.path);
    const sourceDur = Math.max(0.25, meta.durationSec || 2);
    const rawStart = Math.max(0, clip.trimStartSec ?? 0);
    const trimStart = Math.min(rawStart, Math.max(0, sourceDur - 0.25));
    const rawEnd =
      clip.trimEndSec !== undefined && clip.trimEndSec !== null && Number.isFinite(clip.trimEndSec)
        ? Math.min(sourceDur, clip.trimEndSec)
        : sourceDur;
    const trimEnd = Math.max(Math.min(sourceDur, trimStart + 0.25), rawEnd);
    const trimmedDur = Math.max(0.25, Math.round((trimEnd - trimStart) * 1000) / 1000);
    probedClips.push({
      path: clip.path,
      trimStart: Math.round(trimStart * 1000) / 1000,
      trimmedDur,
      hasAudio: meta.hasAudio,
    });
  }

  const reqFade = Math.max(0, Math.min(1.5, opts.crossfadeSec ?? 0));
  const canCrossfade =
    reqFade > 0 &&
    probedClips.length > 1 &&
    probedClips.every((c) => c.trimmedDur >= reqFade * 2 + 0.25);

  const args: string[] = ['-y'];
  const filterParts: string[] = [];

  for (let i = 0; i < probedClips.length; i++) {
    const c = probedClips[i]!;
    args.push('-i', c.path);
    filterParts.push(
      `[${i}:v]trim=start=${c.trimStart.toFixed(3)}:duration=${c.trimmedDur.toFixed(3)},setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,fps=${targetFps},setsar=1,format=yuv420p[v${i}]`,
    );
    if (c.hasAudio) {
      filterParts.push(
        `[${i}:a]atrim=start=${c.trimStart.toFixed(3)}:duration=${c.trimmedDur.toFixed(3)},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a${i}]`,
      );
    } else {
      filterParts.push(
        `anullsrc=r=44100:cl=stereo:d=${c.trimmedDur.toFixed(3)},aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a${i}]`,
      );
    }
  }

  let totalVideoDur = 0;
  if (probedClips.length === 1) {
    filterParts.push('[v0]null[vbase]');
    filterParts.push('[a0]anull[abase]');
    totalVideoDur = probedClips[0]!.trimmedDur;
  } else if (canCrossfade) {
    let cumDur = probedClips[0]!.trimmedDur;
    let prevV = 'v0';
    let prevA = 'a0';
    for (let i = 1; i < probedClips.length; i++) {
      const c = probedClips[i]!;
      const isLast = i === probedClips.length - 1;
      const outV = isLast ? 'vbase' : `vx${i}`;
      const outA = isLast ? 'abase' : `ax${i}`;
      const offset = Math.max(0.05, Math.round((cumDur - reqFade) * 1000) / 1000);
      filterParts.push(
        `[${prevV}][v${i}]xfade=transition=fade:duration=${reqFade.toFixed(3)}:offset=${offset.toFixed(3)}[${outV}]`,
      );
      filterParts.push(
        `[${prevA}][a${i}]acrossfade=d=${reqFade.toFixed(3)}:c1=tri:c2=tri[${outA}]`,
      );
      cumDur = Math.round((cumDur + c.trimmedDur - reqFade) * 1000) / 1000;
      prevV = outV;
      prevA = outA;
    }
    totalVideoDur = Math.max(0.25, cumDur);
  } else {
    const concatPins = probedClips.map((_, i) => `[v${i}][a${i}]`).join('');
    filterParts.push(`${concatPins}concat=n=${probedClips.length}:v=1:a=1[vbase][abase]`);
    totalVideoDur = Math.max(
      0.25,
      Math.round(probedClips.reduce((acc, c) => acc + c.trimmedDur, 0) * 1000) / 1000,
    );
  }

  // Optional Voiceover & BGM inputs
  const hasVo = Boolean(opts.voiceoverPath && fs.existsSync(opts.voiceoverPath));
  const hasBgm = Boolean(opts.bgmPath && fs.existsSync(opts.bgmPath));
  let nextInputIdx = probedClips.length;
  let voIdx = -1;
  let bgmIdx = -1;

  if (hasVo && opts.voiceoverPath) {
    voIdx = nextInputIdx++;
    args.push('-i', opts.voiceoverPath);
  }
  if (hasBgm && opts.bgmPath) {
    bgmIdx = nextInputIdx++;
    args.push('-stream_loop', '-1', '-i', opts.bgmPath);
  }

  const bgmVolDb =
    typeof opts.bgmVolumeDb === 'number' && Number.isFinite(opts.bgmVolumeDb)
      ? Math.max(-40, Math.min(0, opts.bgmVolumeDb))
      : -18;
  const shouldDuck = opts.duckBgm !== false;
  const shouldLoudnorm = opts.normalizeLoudness !== false;
  const durStr = totalVideoDur.toFixed(3);

  if (hasVo && hasBgm) {
    filterParts.push(`[abase]volume=-12dB[abed]`);
    filterParts.push(
      `[${voIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,apad=whole_dur=${durStr},atrim=0:${durStr},asetpts=PTS-STARTPTS[vo_norm]`,
    );
    filterParts.push(
      `[${bgmIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,atrim=0:${durStr},asetpts=PTS-STARTPTS,volume=${bgmVolDb}dB[bgm_vol]`,
    );
    if (shouldDuck) {
      filterParts.push('[vo_norm]asplit=2[vo_sc][vo_mix]');
      filterParts.push(
        '[bgm_vol][vo_sc]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=350[bgm_ducked]',
      );
      filterParts.push(
        '[abed][vo_mix][bgm_ducked]amix=inputs=3:duration=first:dropout_transition=2:normalize=0[amixed]',
      );
    } else {
      filterParts.push(
        '[abed][vo_norm][bgm_vol]amix=inputs=3:duration=first:dropout_transition=2:normalize=0[amixed]',
      );
    }
  } else if (hasVo) {
    filterParts.push(`[abase]volume=-12dB[abed]`);
    filterParts.push(
      `[${voIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,apad=whole_dur=${durStr},atrim=0:${durStr},asetpts=PTS-STARTPTS[vo_norm]`,
    );
    filterParts.push(
      '[abed][vo_norm]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[amixed]',
    );
  } else if (hasBgm) {
    filterParts.push(
      `[${bgmIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,atrim=0:${durStr},asetpts=PTS-STARTPTS,volume=${bgmVolDb}dB[bgm_vol]`,
    );
    filterParts.push(
      '[abase][bgm_vol]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[amixed]',
    );
  } else {
    filterParts.push('[abase]anull[amixed]');
  }

  if (shouldLoudnorm) {
    filterParts.push(
      '[amixed]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=44100,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[aout]',
    );
  } else {
    filterParts.push(
      '[amixed]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[aout]',
    );
  }

  args.push(
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    '[vbase]',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-preset',
    preset,
    '-crf',
    crf,
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(targetFps),
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '44100',
    '-movflags',
    '+faststart',
    opts.outputCleanPath,
  );

  await runBinary('ffmpeg', args, 180_000);
  const metrics = await probeMedia(opts.outputCleanPath);

  let burnedOutputPath: string | null = null;
  let burnedMetrics: FfprobeMetrics | null = null;
  let burnedFfmpegArgs: string[] | null = null;

  if (opts.assSubtitlePath && fs.existsSync(opts.assSubtitlePath) && opts.outputBurnedPath) {
    const escAss = escapeAssFilterPath(opts.assSubtitlePath);
    const assFilter =
      process.platform === 'win32'
        ? `ass=filename='${escAss}':fontsdir='C\\:/Windows/Fonts'`
        : `ass=filename='${escAss}'`;

    burnedFfmpegArgs = [
      '-y',
      '-i',
      opts.outputCleanPath,
      '-vf',
      assFilter,
      '-c:v',
      'libx264',
      '-preset',
      preset,
      '-crf',
      crf,
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(targetFps),
      '-c:a',
      'copy',
      '-movflags',
      '+faststart',
      opts.outputBurnedPath,
    ];
    await runBinary('ffmpeg', burnedFfmpegArgs, 180_000);
    burnedOutputPath = opts.outputBurnedPath;
    burnedMetrics = await probeMedia(opts.outputBurnedPath);
  }

  let integratedLufs: number | null = null;
  try {
    const energy = await analyzeAudioEnergyDrops(opts.outputCleanPath);
    integratedLufs = energy.integratedLufs;
  } catch {
    integratedLufs = null;
  }

  return {
    cleanOutputPath: opts.outputCleanPath,
    burnedOutputPath,
    metrics,
    burnedMetrics,
    integratedLufs,
    crossfadeApplied: canCrossfade,
    clippedDurationsSec: probedClips.map((c) => c.trimmedDur),
    totalDurationSec: Math.round(metrics.durationSec * 1000) / 1000,
    ffmpegArgs: args,
    burnedFfmpegArgs,
  };
}

export function writePs1FallbackScript(
  invocations: Array<{ description: string; binary: string; args: string[] }>,
  outPs1Path: string,
): string {
  fs.mkdirSync(path.dirname(outPs1Path), { recursive: true });
  const lines = [
    '# FlowForge Studio — Local FFmpeg PowerShell Fallback Script',
    '# Generated automatically with quoted arguments (safe on Windows)',
    '$ErrorActionPreference = "Stop"',
    '',
  ];
  for (const inv of invocations) {
    lines.push(`# ${inv.description}`);
    const escaped = inv.args.map((a) => `'${a.replace(/'/g, "''")}'`).join(' ');
    lines.push(`& ${inv.binary} ${escaped}`);
    lines.push('');
  }
  fs.writeFileSync(outPs1Path, lines.join('\r\n'), 'utf-8');
  return outPs1Path;
}

export async function concatVideosNormalized(opts: {
  inputPaths: string[];
  outMp4Path: string;
  aspectRatio?: AspectRatio;
  resolutionTier?: '360p' | '720p' | '1080p';
}): Promise<{
  outputPath: string;
  metrics: FfprobeMetrics;
  ffmpegArgs: string[];
}> {
  if (opts.inputPaths.length === 0) {
    throw new Error('concatVideosNormalized requires at least 1 input video path.');
  }
  fs.mkdirSync(path.dirname(opts.outMp4Path), { recursive: true });
  const { width, height } = resolveDimensions(
    opts.aspectRatio ?? '9:16',
    opts.resolutionTier ?? '360p',
  );

  const args: string[] = ['-y'];
  const filterSegments: string[] = [];
  const concatInputs: string[] = [];

  for (let i = 0; i < opts.inputPaths.length; i++) {
    const inputPath = opts.inputPaths[i]!;
    const meta = await probeMedia(inputPath);
    const clipDuration = Math.max(0.5, meta.durationSec || 2);
    args.push('-i', inputPath);
    filterSegments.push(
      `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,fps=24,setsar=1[v${i}]`,
    );
    if (meta.hasAudio) {
      filterSegments.push(
        `[${i}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a${i}]`,
      );
    } else {
      // Safe fallback for video-only clips (Google Flow UI / Veo video-only exports)
      filterSegments.push(
        `anullsrc=r=44100:cl=stereo:d=${clipDuration},aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a${i}]`,
      );
    }
    concatInputs.push(`[v${i}][a${i}]`);
  }

  const tier = opts.resolutionTier ?? '360p';
  const preset = tier === '360p' ? 'ultrafast' : 'medium';
  const crf = tier === '360p' ? '23' : '19';
  const filterComplex = `${filterSegments.join(';')};${concatInputs.join('')}concat=n=${opts.inputPaths.length}:v=1:a=1[vout][aout]`;
  args.push(
    '-filter_complex',
    filterComplex,
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-preset',
    preset,
    '-crf',
    crf,
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    tier === '360p' ? '128k' : '192k',
    '-movflags',
    '+faststart',
    opts.outMp4Path,
  );

  await runBinary('ffmpeg', args, 90_000);
  const metrics = await probeMedia(opts.outMp4Path);
  return {
    outputPath: opts.outMp4Path,
    metrics,
    ffmpegArgs: args,
  };
}

export async function assembleCartesianUgcMatrix(opts: {
  hookClips: Array<{ id: string; path: string }>;
  lockedBodyClipPath: string;
  ctaClips?: Array<{ id: string; path: string }>;
  outputDir: string;
  aspectRatio?: AspectRatio;
  resolutionTier?: '360p' | '720p' | '1080p';
}): Promise<Array<{ variantId: string; hookId: string; ctaId: string; outputPath: string; durationSec: number }>> {
  fs.mkdirSync(opts.outputDir, { recursive: true });
  const ctaList =
    opts.ctaClips && opts.ctaClips.length > 0
      ? opts.ctaClips
      : [{ id: 'cta_default', path: '' }];

  const variants: Array<{
    variantId: string;
    hookId: string;
    ctaId: string;
    outputPath: string;
    durationSec: number;
  }> = [];

  for (const hook of opts.hookClips) {
    for (const cta of ctaList) {
      const variantId = sanitizeSlug(`ugc_${hook.id}_${cta.id}`, 'ugc_variant');
      const outPath = path.join(opts.outputDir, `${variantId}.mp4`);
      const inputs = [hook.path, opts.lockedBodyClipPath];
      if (cta.path && fs.existsSync(cta.path)) {
        inputs.push(cta.path);
      }
      const res = await concatVideosNormalized({
        inputPaths: inputs,
        outMp4Path: outPath,
        aspectRatio: opts.aspectRatio ?? '9:16',
        resolutionTier: opts.resolutionTier ?? '360p',
      });
      variants.push({
        variantId,
        hookId: hook.id,
        ctaId: cta.id,
        outputPath: res.outputPath,
        durationSec: res.metrics.durationSec,
      });
    }
  }

  return variants;
}

// ============================================================================
// 7. Case C5 Zero-Video-Gen: Center-Safe 9:16 Crop & Localized Audio Track Swap
// ============================================================================

export async function centerSafeCropTo916(opts: {
  inputPath: string;
  outPath: string;
  startSec?: number;
  durationSec?: number;
  targetWidth?: number;
  targetHeight?: number;
}): Promise<{ outputPath: string; metrics: FfprobeMetrics; ffmpegArgs: string[] }> {
  fs.mkdirSync(path.dirname(opts.outPath), { recursive: true });
  const meta = await probeMedia(opts.inputPath);
  const targetW = opts.targetWidth ?? 360;
  const targetH = opts.targetHeight ?? 640;

  // If input is wider than 9:16, center-crop horizontally to 9:16; otherwise fit cleanly
  const isWiderThan916 = meta.width / Math.max(1, meta.height) > 9 / 16 + 0.02;
  const vf = isWiderThan916
    ? `crop=ih*9/16:ih:(iw-ih*9/16)/2:0,scale=${targetW}:${targetH},setsar=1`
    : `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2,setsar=1`;

  const args: string[] = ['-y'];
  if (opts.startSec !== undefined && opts.startSec > 0) {
    args.push('-ss', String(opts.startSec));
  }
  args.push('-i', opts.inputPath);
  if (opts.durationSec !== undefined && opts.durationSec > 0) {
    args.push('-t', String(opts.durationSec));
  }
  args.push(
    '-vf',
    vf,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '96k',
    '-movflags',
    '+faststart',
    opts.outPath,
  );

  await runBinary('ffmpeg', args, 60_000);
  const metrics = await probeMedia(opts.outPath);
  return { outputPath: opts.outPath, metrics, ffmpegArgs: args };
}

export async function swapAudioTrack(opts: {
  videoPath: string;
  outPath: string;
  newAudioPath?: string;
  /** @deprecated Sine beep fallback removed; clean `anullsrc` silence bed is used when no audio file is supplied. */
  syntheticToneHz?: number;
}): Promise<{ outputPath: string; metrics: FfprobeMetrics; ffmpegArgs: string[] }> {
  fs.mkdirSync(path.dirname(opts.outPath), { recursive: true });
  const meta = await probeMedia(opts.videoPath);
  const dur = Math.max(0.5, meta.durationSec || 2);

  const args: string[] = ['-y', '-i', opts.videoPath];
  if (opts.newAudioPath && fs.existsSync(opts.newAudioPath)) {
    args.push('-i', opts.newAudioPath);
  } else {
    args.push('-f', 'lavfi', '-i', `anullsrc=r=44100:cl=stereo:d=${dur.toFixed(3)}`);
  }

  args.push(
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-shortest',
    '-movflags',
    '+faststart',
    opts.outPath,
  );

  await runBinary('ffmpeg', args, 45_000);
  const metrics = await probeMedia(opts.outPath);
  return { outputPath: opts.outPath, metrics, ffmpegArgs: args };
}

// ============================================================================
// 8. 60fps Code Explainer Engine: MJPEG Pipe Encoder, WebM CFR Transcode,
//    and Deterministic Server-Side FFmpeg Preview Renderer
// ============================================================================

function ensureEvenDimension(value: number, fallback: number): number {
  const safe = Number.isFinite(value) && value >= 128 ? Math.round(value) : fallback;
  return safe % 2 === 0 ? safe : safe + 1;
}

function toFfmpegHexColor(hex: string | undefined, fallback = '0x0f172a'): string {
  if (!hex) return fallback;
  const cleaned = hex.trim().replace(/^#/, '').replace(/^0x/i, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `0x${cleaned}`;
  }
  return fallback;
}

export interface MjpegPipeEncoderOptions {
  outputPath: string;
  width: number;
  height: number;
  fps: 30 | 60;
  crf?: number;
  preset?: 'ultrafast' | 'veryfast' | 'fast' | 'medium';
}

export interface MjpegPipeEncoderHandle {
  outputPath: string;
  width: number;
  height: number;
  fps: 30 | 60;
  writeChunk(buf: Buffer): Promise<void>;
  finish(): Promise<{ outputPath: string; stderrTail: string }>;
  abort(): void;
  getBytesWritten(): number;
  isClosed(): boolean;
}

/**
 * Spawns local FFmpeg reading concatenated MJPEG (`image2pipe`) frames from `stdin`
 * and encoding a constant-frame-rate (`30` or `60` fps) H.264 `yuv420p` MP4 with stereo AAC silence bed.
 * Handles backpressure cleanly via `stdin.write()` + `drain` without accumulating frames in RAM.
 */
export function createMjpegPipeEncoder(opts: MjpegPipeEncoderOptions): MjpegPipeEncoderHandle {
  fs.mkdirSync(path.dirname(opts.outputPath), { recursive: true });
  const width = ensureEvenDimension(opts.width, 1280);
  const height = ensureEvenDimension(opts.height, 720);
  const fps: 30 | 60 = opts.fps === 30 ? 30 : 60;
  const crf =
    typeof opts.crf === 'number' && Number.isFinite(opts.crf)
      ? Math.max(12, Math.min(30, Math.round(opts.crf)))
      : 18;
  const preset = opts.preset ?? 'medium';

  const args = [
    '-y',
    '-f',
    'image2pipe',
    '-vcodec',
    'mjpeg',
    '-framerate',
    String(fps),
    '-i',
    'pipe:0',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=44100:cl=stereo',
    '-shortest',
    '-vf',
    `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p`,
    '-c:v',
    'libx264',
    '-preset',
    preset,
    '-crf',
    String(crf),
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(fps),
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    opts.outputPath,
  ];

  const child = spawn('ffmpeg', args, {
    windowsHide: true,
    stdio: ['pipe', 'ignore', 'pipe'],
  });

  let stderrBuffer = '';
  let closed = false;
  let aborted = false;
  let bytesWritten = 0;
  let spawnError: Error | null = null;
  let exitCode: number | null = null;
  let exitSignal: NodeJS.Signals | null = null;

  child.stderr.on('data', (chunk: Buffer) => {
    stderrBuffer += chunk.toString('utf-8');
    if (stderrBuffer.length > 12_000) {
      stderrBuffer = stderrBuffer.slice(-8_000);
    }
  });

  // Prevent unhandled EPIPE error crashes if FFmpeg exits early on malformed input
  child.stdin.on('error', (err: NodeJS.ErrnoException) => {
    if (!aborted && err.code !== 'EPIPE' && err.code !== 'ERR_STREAM_DESTROYED') {
      spawnError = err;
    }
  });

  const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolve) => {
      child.once('error', (err) => {
        spawnError = err;
        closed = true;
        resolve({ code: -1, signal: null });
      });
      child.once('close', (code, signal) => {
        exitCode = code;
        exitSignal = signal;
        closed = true;
        resolve({ code, signal });
      });
    },
  );

  const writeChunk = async (buf: Buffer): Promise<void> => {
    if (aborted) {
      throw new Error('FFmpeg MJPEG pipe encoder was aborted.');
    }
    if (spawnError) {
      throw new Error(`FFmpeg pipe error: ${spawnError.message}`);
    }
    if (closed || child.stdin.destroyed || child.stdin.writableEnded) {
      throw new Error(
        `FFmpeg MJPEG pipe is already closed (code=${exitCode ?? 'unknown'}): ${stderrBuffer.slice(-400)}`,
      );
    }
    if (buf.length === 0) return;

    bytesWritten += buf.length;
    const canContinue = child.stdin.write(buf);
    if (canContinue) return;

    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        child.stdin.off('drain', onDrain);
        child.stdin.off('error', onErr);
        child.off('close', onClose);
      };
      const onDrain = () => {
        cleanup();
        resolve();
      };
      const onErr = (err: Error) => {
        cleanup();
        reject(new Error(`FFmpeg stdin write failed: ${err.message}`));
      };
      const onClose = () => {
        cleanup();
        if (aborted) {
          reject(new Error('FFmpeg MJPEG pipe aborted during drain.'));
        } else {
          reject(
            new Error(
              `FFmpeg exited prematurely during frame stream (code=${exitCode ?? 'unknown'}): ${stderrBuffer.slice(-400)}`,
            ),
          );
        }
      };
      child.stdin.once('drain', onDrain);
      child.stdin.once('error', onErr);
      child.once('close', onClose);
    });
  };

  const finish = async (): Promise<{ outputPath: string; stderrTail: string }> => {
    if (aborted) {
      throw new Error('Cannot finish an aborted FFmpeg MJPEG pipe session.');
    }
    if (!child.stdin.destroyed && !child.stdin.writableEnded) {
      child.stdin.end();
    }
    const { code, signal } = await exitPromise;
    if (spawnError) {
      throw new Error(`FFmpeg pipe spawn error: ${spawnError.message}`);
    }
    if (code !== 0) {
      throw new Error(
        `FFmpeg MJPEG pipe exited with code ${code ?? 'null'} (signal=${signal ?? 'none'}): ${stderrBuffer.slice(-600)}`,
      );
    }
    if (!fs.existsSync(opts.outputPath) || fs.statSync(opts.outputPath).size === 0) {
      throw new Error('FFmpeg MJPEG pipe finished without writing a valid MP4 output.');
    }
    return {
      outputPath: opts.outputPath,
      stderrTail: stderrBuffer.slice(-1000),
    };
  };

  const abort = (): void => {
    if (aborted) return;
    aborted = true;
    closed = true;
    try {
      if (!child.stdin.destroyed) {
        child.stdin.destroy();
      }
    } catch {
      // ignore
    }
    try {
      if (child.exitCode === null && !child.killed) {
        child.kill('SIGTERM');
        setTimeout(() => {
          try {
            if (child.exitCode === null && !child.killed) {
              child.kill('SIGKILL');
            }
          } catch {
            // ignore
          }
        }, 1500).unref();
      }
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(opts.outputPath)) {
        fs.rmSync(opts.outputPath, { force: true });
      }
    } catch {
      // ignore transient Windows file lock
    }
  };

  return {
    outputPath: opts.outputPath,
    width,
    height,
    fps,
    writeChunk,
    finish,
    abort,
    getBytesWritten: () => bytesWritten,
    isClosed: () => closed || aborted,
  };
}

export interface TranscodeWebmToCfrMp4Options {
  inputPath: string;
  outputPath: string;
  width: number;
  height: number;
  fps: 30 | 60;
}

/**
 * Transcodes a browser MediaRecorder WebM capture into a strict constant-frame-rate
 * H.264 `yuv420p` + AAC stereo MP4 using local FFmpeg (`windowsHide: true`).
 */
export async function transcodeWebmToCfrMp4(
  opts: TranscodeWebmToCfrMp4Options,
): Promise<{ outputPath: string; metrics: FfprobeMetrics; ffmpegArgs: string[] }> {
  if (!opts.inputPath || !fs.existsSync(opts.inputPath)) {
    throw new Error(`Input WebM file not found: "${opts.inputPath}"`);
  }
  fs.mkdirSync(path.dirname(opts.outputPath), { recursive: true });

  const width = ensureEvenDimension(opts.width, 1280);
  const height = ensureEvenDimension(opts.height, 720);
  const fps: 30 | 60 = opts.fps === 30 ? 30 : 60;

  let hasInputAudio = false;
  try {
    const probed = await probeMedia(opts.inputPath);
    hasInputAudio = probed.hasAudio;
  } catch {
    hasInputAudio = false;
  }

  const vf = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,fps=${fps},setsar=1,format=yuv420p`;

  const args: string[] = ['-y', '-i', opts.inputPath];
  if (hasInputAudio) {
    args.push(
      '-vf',
      vf,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(fps),
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '44100',
      '-movflags',
      '+faststart',
      opts.outputPath,
    );
  } else {
    args.push(
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=stereo',
      '-vf',
      vf,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-shortest',
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(fps),
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '44100',
      '-movflags',
      '+faststart',
      opts.outputPath,
    );
  }

  await runBinary('ffmpeg', args, 180_000);
  const metrics = await probeMedia(opts.outputPath);
  return {
    outputPath: opts.outputPath,
    metrics,
    ffmpegArgs: args,
  };
}

/**
 * Burns a UTF-8 Vietnamese `.ass` subtitle file onto an existing MP4 while preserving exact CFR FPS.
 */
export async function burnAssSubtitlesCfr(opts: {
  inputPath: string;
  outputPath: string;
  assPath: string;
  fps: 24 | 30 | 60;
  preset?: 'veryfast' | 'fast' | 'medium';
  crf?: number;
}): Promise<{ outputPath: string; metrics: FfprobeMetrics; ffmpegArgs: string[] }> {
  fs.mkdirSync(path.dirname(opts.outputPath), { recursive: true });
  const escAss = escapeAssFilterPath(opts.assPath);
  const assFilter =
    process.platform === 'win32'
      ? `ass=filename='${escAss}':fontsdir='C\\:/Windows/Fonts'`
      : `ass=filename='${escAss}'`;

  const args = [
    '-y',
    '-i',
    opts.inputPath,
    '-vf',
    assFilter,
    '-c:v',
    'libx264',
    '-preset',
    opts.preset ?? 'fast',
    '-crf',
    String(opts.crf ?? 19),
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(opts.fps),
    '-c:a',
    'copy',
    '-movflags',
    '+faststart',
    opts.outputPath,
  ];

  await runBinary('ffmpeg', args, 180_000);
  const metrics = await probeMedia(opts.outputPath);
  return {
    outputPath: opts.outputPath,
    metrics,
    ffmpegArgs: args,
  };
}

export interface RenderExplainerServerFallbackOptions {
  project?: Pick<ExplainerProject, 'title' | 'stylePresetId' | 'scenes'>;
  scenes?: ExplainerScene[];
  stylePreset?: ExplainerStylePreset;
  outputPath: string;
  width: number;
  height: number;
  fps: 30 | 60;
  assPath?: string | null;
}

/**
 * Deterministic server-side 30/60fps Code Explainer fallback renderer using local FFmpeg
 * `lavfi` cards + editorial frame accents + optional UTF-8 Vietnamese `libass` subtitle burn-in.
 * Enables headless API rendering and real 60fps MP4 verification with zero browser dependency.
 */
export async function renderExplainerServerFallback(
  opts: RenderExplainerServerFallbackOptions,
): Promise<{ outputPath: string; metrics: FfprobeMetrics; ffmpegArgs: string[] }> {
  fs.mkdirSync(path.dirname(opts.outputPath), { recursive: true });

  const width = ensureEvenDimension(opts.width, 1280);
  const height = ensureEvenDimension(opts.height, 720);
  const fps: 30 | 60 = opts.fps === 30 ? 30 : 60;
  const style =
    opts.stylePreset ?? getExplainerStylePreset(opts.project?.stylePresetId ?? 'vox_editorial');
  const rawScenes = opts.scenes ?? opts.project?.scenes ?? [];
  const effectiveScenes =
    rawScenes.length > 0
      ? rawScenes
      : [
          {
            id: 'fallback_1',
            index: 0,
            templateId: 'hook_kinetic' as const,
            title: opts.project?.title || 'FlowForge Explainer 60fps',
            subtitle: 'Code-Rendered Motion Graphics',
            eyebrow: style.name,
            bullets: [],
            narrationVi: '',
            durationSec: 3,
            transition: 'fade' as const,
            seed: 1001,
            data: {},
          },
        ];

  const bgHex = toFfmpegHexColor(style.palette.bg, '0x0f172a');
  const surfaceHex = toFfmpegHexColor(style.palette.surface, '0x1e293b');
  const inkHex = toFfmpegHexColor(style.palette.ink, '0xf8fafc');
  const accentHex = toFfmpegHexColor(style.palette.accent, '0xff5a1f');
  const accent2Hex = toFfmpegHexColor(style.palette.accent2, '0x38bdf8');
  const fontPrefix = resolveDrawtextFontPrefix();

  const marginX = Math.round(width * 0.06);
  const marginY = Math.round(height * 0.08);
  const cardW = width - marginX * 2;
  const cardH = height - marginY * 2;
  const titleSize = Math.max(24, Math.round(Math.min(width, height) * 0.052));
  const eyebrowSize = Math.max(16, Math.round(Math.min(width, height) * 0.028));
  const subSize = Math.max(18, Math.round(Math.min(width, height) * 0.032));

  const args: string[] = ['-y'];
  const filterParts: string[] = [];
  const concatPins: string[] = [];
  let totalDur = 0;

  for (let i = 0; i < effectiveScenes.length; i++) {
    const sc = effectiveScenes[i]!;
    const dur = Math.max(1.0, Math.min(15.0, Number(sc.durationSec) || 4));
    totalDur += dur;

    const sceneAccent = toFfmpegHexColor(sc.accentColor, i % 2 === 0 ? accentHex : accent2Hex);
    args.push('-f', 'lavfi', '-i', `color=c=${bgHex}:s=${width}x${height}:r=${fps}:d=${dur.toFixed(3)}`);

    const progressW = Math.max(24, Math.round((cardW * (i + 1)) / effectiveScenes.length));
    const ops: string[] = [
      // Outer editorial surface card
      `drawbox=x=${marginX}:y=${marginY}:w=${cardW}:h=${cardH}:color=${surfaceHex}@0.92:t=fill`,
      // Thin accent border
      `drawbox=x=${marginX}:y=${marginY}:w=${cardW}:h=${cardH}:color=${sceneAccent}@0.75:t=3`,
      // Top accent header bar
      `drawbox=x=${marginX}:y=${marginY}:w=${cardW}:h=10:color=${sceneAccent}@1.0:t=fill`,
      // Bottom scene progress bar
      `drawbox=x=${marginX}:y=${height - marginY - 12}:w=${progressW}:h=8:color=${accent2Hex}@0.95:t=fill`,
    ];

    if (fontPrefix) {
      const eyebrow = escapeDrawtext(
        sc.eyebrow || `SCENE ${i + 1}/${effectiveScenes.length} - ${sc.templateId.toUpperCase()}`,
      );
      const title = escapeDrawtext(sc.title || `Scene ${i + 1}`);
      const sub = escapeDrawtext(
        sc.metricValue
          ? `${sc.metricLabel ? `${sc.metricLabel}: ` : ''}${sc.metricValue}`
          : sc.subtitle || style.name,
      );
      ops.push(
        `drawtext=${fontPrefix}text='${eyebrow}':fontcolor=${sceneAccent}:fontsize=${eyebrowSize}:x=${marginX + 36}:y=${marginY + 46}`,
        `drawtext=${fontPrefix}text='${title}':fontcolor=${inkHex}:fontsize=${titleSize}:x=${marginX + 36}:y=${Math.round(height * 0.36)}`,
        `drawtext=${fontPrefix}text='${sub}':fontcolor=${accent2Hex}:fontsize=${subSize}:x=${marginX + 36}:y=${Math.round(height * 0.36) + titleSize + 28}`,
      );
    }

    filterParts.push(`[${i}:v]${ops.join(',')}[v${i}]`);
    concatPins.push(`[v${i}]`);
  }

  const safeTotalDur = Math.max(1.0, Math.round(totalDur * 1000) / 1000);
  const hasAss = Boolean(opts.assPath && fs.existsSync(opts.assPath));

  if (effectiveScenes.length === 1) {
    filterParts.push(`[v0]fps=${fps},setsar=1,format=yuv420p[vcat]`);
  } else {
    filterParts.push(
      `${concatPins.join('')}concat=n=${effectiveScenes.length}:v=1:a=0,fps=${fps},setsar=1,format=yuv420p[vcat]`,
    );
  }

  if (hasAss && opts.assPath) {
    const escAss = escapeAssFilterPath(opts.assPath);
    const assFilter =
      process.platform === 'win32'
        ? `ass=filename='${escAss}':fontsdir='C\\:/Windows/Fonts'`
        : `ass=filename='${escAss}'`;
    filterParts.push(`[vcat]${assFilter}[vout]`);
  } else {
    filterParts.push('[vcat]null[vout]');
  }

  filterParts.push(
    `anullsrc=r=44100:cl=stereo:d=${safeTotalDur.toFixed(3)},aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[aout]`,
  );

  args.push(
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '19',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(fps),
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '44100',
    '-movflags',
    '+faststart',
    opts.outputPath,
  );

  await runBinary('ffmpeg', args, 180_000);
  const metrics = await probeMedia(opts.outputPath);
  return {
    outputPath: opts.outputPath,
    metrics,
    ffmpegArgs: args,
  };
}
