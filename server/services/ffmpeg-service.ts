import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AspectRatio, FfprobeMetrics } from '@shared/index';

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
      ['-y', '-sseof', '-0.12', '-i', videoPath, '-update', '1', '-frames:v', '1', outPngPath],
      20_000,
    );
  } catch {
    // Fallback to frame 0 if clip is shorter than 0.12s
    await runBinary(
      'ffmpeg',
      ['-y', '-i', videoPath, '-update', '1', '-frames:v', '1', outPngPath],
      20_000,
    );
  }
  return outPngPath;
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
  const summaryMatch = stderr.match(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/);
  if (summaryMatch) {
    integratedLufs = Number(summaryMatch[1]);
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
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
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
  syntheticToneHz?: number;
}): Promise<{ outputPath: string; metrics: FfprobeMetrics; ffmpegArgs: string[] }> {
  fs.mkdirSync(path.dirname(opts.outPath), { recursive: true });
  const meta = await probeMedia(opts.videoPath);
  const dur = Math.max(1, meta.durationSec || 2);

  const args: string[] = ['-y', '-i', opts.videoPath];
  if (opts.newAudioPath && fs.existsSync(opts.newAudioPath)) {
    args.push('-i', opts.newAudioPath);
  } else {
    const hz = Math.max(180, Math.min(1000, opts.syntheticToneHz ?? 528));
    args.push('-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=44100:duration=${dur}`);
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
