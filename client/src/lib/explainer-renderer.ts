import {
  computeExplainerDurationSec,
  getExplainerStylePreset,
  type ExplainerAspectRatio,
  type ExplainerCurveType,
  type ExplainerFps,
  type ExplainerProject,
  type ExplainerReadcheckIssue,
  type ExplainerReadcheckReport,
  type ExplainerResolutionTier,
  type ExplainerScene,
  type ExplainerStylePreset,
  type SubtitlePreset,
} from '@shared/index';
import {
  abortExplainerRender,
  finishExplainerRender,
  startExplainerRender,
  uploadExplainerRenderChunk,
  type FinishExplainerRenderResponse,
} from './explainer-api';

// ============================================================================
// Public Types
// ============================================================================

export interface TextBox {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
}

export interface RenderFrameOptions {
  collectBoxes?: TextBox[];
  showSceneProgressBar?: boolean;
}

export interface SceneTimingWindow {
  scene: ExplainerScene;
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface FrameExportProgress {
  phase: 'starting' | 'rendering' | 'encoding' | 'done' | 'aborted';
  renderedFrames: number;
  totalFrames: number;
  percent: number;
  chunksUploaded: number;
  elapsedMs: number;
  message: string;
}

export interface ExportExplainerFramesOptions {
  project: ExplainerProject;
  resolutionTier: ExplainerResolutionTier;
  fps: ExplainerFps;
  includeVoiceover: boolean;
  generateTts: boolean;
  voiceName?: string;
  bgmPath?: string | null;
  bgmVolumeDb?: number;
  duckBgm?: boolean;
  normalizeLoudness?: boolean;
  burnSubtitles: boolean;
  subtitlePreset: SubtitlePreset;
  signal?: AbortSignal;
  onProgress?: (progress: FrameExportProgress) => void;
}

// ============================================================================
// Deterministic Math, Seeded PRNG, Value Noise & Easing (100% Pure Seeded)
// ============================================================================

export function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function valueNoise2D(x: number, y: number, seed = 1001): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const p = clamp01(t);
  return 1 - Math.pow(1 - p, 3);
}

function easeInOutCubic(t: number): number {
  const p = clamp01(t);
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
}

function easeOutQuart(t: number): number {
  const p = clamp01(t);
  return 1 - Math.pow(1 - p, 4);
}

function springOut(t: number): number {
  const p = clamp01(t);
  if (p === 0 || p === 1) return p;
  return 1 - Math.pow(2, -9 * p) * Math.cos(p * Math.PI * 2.2);
}

export function resolveExplainerDimensions(
  aspectRatio: ExplainerAspectRatio,
  tier: ExplainerResolutionTier,
): { width: number; height: number } {
  if (aspectRatio === '9:16') {
    return tier === '1080p' ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
  }
  return tier === '1080p' ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
}

export function computeSceneTimeline(scenes: ReadonlyArray<ExplainerScene>): SceneTimingWindow[] {
  const windows: SceneTimingWindow[] = [];
  let cursor = 0;
  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i]!;
    const durationSec = Math.max(2, Math.min(15, Number(scene.durationSec) || 4));
    windows.push({
      scene,
      index: i,
      startSec: cursor,
      endSec: cursor + durationSec,
      durationSec,
    });
    cursor += durationSec;
  }
  return windows;
}

// ============================================================================
// Color & Geometry Helpers
// ============================================================================

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0]! + clean[0]!, 16);
    const g = parseInt(clean[1]! + clean[1]!, 16);
    const b = parseInt(clean[2]! + clean[2]!, 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return hex;
}

function isLightHex(hex: string): boolean {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b > 148;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function formatAnimatedNumericString(raw: string, progress: number): string {
  const match = /^([^0-9+-]*)([+-]?\d+(?:[.,]\d+)?)(.*)$/.exec(raw.trim());
  if (!match) return raw;
  const prefix = match[1] ?? '';
  const numStr = match[2] ?? '';
  const suffix = match[3] ?? '';
  const hasCommaThousands = /^\d{1,3}(,\d{3})+$/.test(numStr);
  const normalized = hasCommaThousands ? numStr.replace(/,/g, '') : numStr.replace(',', '.');
  const targetVal = Number(normalized);
  if (!Number.isFinite(targetVal)) return raw;

  const p = easeOutQuart(progress);
  const curVal = targetVal * p;
  if (hasCommaThousands) {
    return `${prefix}${Math.round(curVal).toLocaleString('en-US')}${suffix}`;
  }
  const decimals = normalized.includes('.') ? normalized.split('.')[1]!.length : 0;
  const formatted = decimals > 0 ? curVal.toFixed(decimals) : String(Math.round(curVal));
  return `${prefix}${formatted}${suffix}`;
}

// ============================================================================
// Typography & Collision-Tracked Text Rendering (Vietnamese NFC Ready)
// ============================================================================

interface WrapTextOptions {
  id: string;
  x: number;
  y: number;
  maxWidth: number;
  fontSize: number;
  fontWeight?: number | string;
  fontFamily: string;
  color: string;
  lineHeight?: number;
  maxLines?: number;
  align?: CanvasTextAlign;
  alpha?: number;
  collectBoxes?: TextBox[];
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const clean = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  // Fit last line with ellipsis if wider than maxWidth or truncated
  const usedWords = lines.join(' ').split(' ').length;
  const wasTruncated = usedWords < words.length;
  if (lines.length > 0) {
    let last = lines[lines.length - 1]!;
    if (wasTruncated && !last.endsWith('…')) {
      last = `${last}…`;
    }
    while (ctx.measureText(last).width > maxWidth && last.length > 2) {
      last = `${last.slice(0, -2).trimEnd()}…`;
    }
    lines[lines.length - 1] = last;
  }
  return lines;
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  opts: WrapTextOptions,
): { bottomY: number; width: number; height: number; lineCount: number } {
  const clean = text.normalize('NFC').trim();
  if (!clean) {
    return { bottomY: opts.y, width: 0, height: 0, lineCount: 0 };
  }
  const weight = opts.fontWeight ?? 700;
  const lineH = Math.round(opts.fontSize * (opts.lineHeight ?? 1.24));
  const maxLines = opts.maxLines ?? 3;
  const align = opts.align ?? 'left';

  ctx.save();
  if (opts.alpha !== undefined) ctx.globalAlpha *= clamp01(opts.alpha);
  ctx.font = `${weight} ${Math.round(opts.fontSize)}px ${opts.fontFamily}`;
  ctx.fillStyle = opts.color;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';

  const lines = wrapLines(ctx, clean, Math.max(40, opts.maxWidth), maxLines);
  let maxLineW = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const lw = Math.min(opts.maxWidth, ctx.measureText(line).width);
    if (lw > maxLineW) maxLineW = lw;
    ctx.fillText(line, opts.x, opts.y + i * lineH);
  }
  ctx.restore();

  const totalH = lines.length > 0 ? (lines.length - 1) * lineH + opts.fontSize * 1.08 : 0;
  const boxX =
    align === 'center'
      ? opts.x - maxLineW / 2
      : align === 'right'
        ? opts.x - maxLineW
        : opts.x;

  if (opts.collectBoxes && lines.length > 0 && maxLineW > 1) {
    opts.collectBoxes.push({
      id: opts.id,
      label: clean.slice(0, 36),
      x: boxX,
      y: opts.y,
      w: maxLineW,
      h: totalH,
      fontSize: opts.fontSize,
    });
  }

  return {
    bottomY: opts.y + totalH,
    width: maxLineW,
    height: totalH,
    lineCount: lines.length,
  };
}

function drawSingleLineFit(
  ctx: CanvasRenderingContext2D,
  text: string,
  opts: {
    id: string;
    x: number;
    y: number;
    maxWidth: number;
    fontSize: number;
    minFontSize?: number;
    fontWeight?: number | string;
    fontFamily: string;
    color: string;
    align?: CanvasTextAlign;
    baseline?: CanvasTextBaseline;
    alpha?: number;
    collectBoxes?: TextBox[];
  },
): { width: number; fontSize: number } {
  const clean = text.normalize('NFC').trim();
  if (!clean) return { width: 0, fontSize: opts.fontSize };
  const weight = opts.fontWeight ?? 700;
  const minFs = opts.minFontSize ?? 14;
  let fs = Math.max(minFs, opts.fontSize);

  ctx.save();
  if (opts.alpha !== undefined) ctx.globalAlpha *= clamp01(opts.alpha);
  ctx.font = `${weight} ${Math.round(fs)}px ${opts.fontFamily}`;
  let measured = ctx.measureText(clean).width;
  while (measured > opts.maxWidth && fs > minFs) {
    fs = Math.max(minFs, fs - 1.5);
    ctx.font = `${weight} ${Math.round(fs)}px ${opts.fontFamily}`;
    measured = ctx.measureText(clean).width;
  }

  let display = clean;
  while (ctx.measureText(display).width > opts.maxWidth && display.length > 2) {
    display = `${display.slice(0, -2).trimEnd()}…`;
  }
  const finalW = Math.min(opts.maxWidth, ctx.measureText(display).width);
  const align = opts.align ?? 'left';
  const baseline = opts.baseline ?? 'top';

  ctx.fillStyle = opts.color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(display, opts.x, opts.y);
  ctx.restore();

  if (opts.collectBoxes && finalW > 1) {
    const boxX =
      align === 'center'
        ? opts.x - finalW / 2
        : align === 'right'
          ? opts.x - finalW
          : opts.x;
    const boxY =
      baseline === 'middle'
        ? opts.y - fs * 0.52
        : baseline === 'bottom' || baseline === 'alphabetic'
          ? opts.y - fs
          : opts.y;
    opts.collectBoxes.push({
      id: opts.id,
      label: display.slice(0, 36),
      x: boxX,
      y: boxY,
      w: finalW,
      h: fs * 1.06,
      fontSize: fs,
    });
  }

  return { width: finalW, fontSize: fs };
}

// ============================================================================
// Procedural Backgrounds for All 6 Channel Style Presets
// ============================================================================

function drawPresetBackground(
  ctx: CanvasRenderingContext2D,
  preset: ExplainerStylePreset,
  width: number,
  height: number,
  tSec: number,
  seed: number,
): void {
  const { palette, bgStyle } = preset;
  const S = Math.min(width, height) / 720;

  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  if (bgStyle === 'halftone_paper') {
    // Warm editorial paper vignette + deterministic halftone dots + margin frame
    const paperGrad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.42,
      Math.min(width, height) * 0.1,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.78,
    );
    paperGrad.addColorStop(0, 'rgba(255, 252, 245, 0.45)');
    paperGrad.addColorStop(1, 'rgba(180, 160, 128, 0.16)');
    ctx.fillStyle = paperGrad;
    ctx.fillRect(0, 0, width, height);

    const spacing = Math.round(28 * S);
    ctx.fillStyle = 'rgba(26, 26, 26, 0.065)';
    for (let gx = spacing; gx < width; gx += spacing) {
      for (let gy = spacing; gy < height; gy += spacing) {
        const n = valueNoise2D(gx * 0.015, gy * 0.015, seed);
        if (n > 0.35) {
          const r = (0.7 + n * 1.15) * S;
          ctx.beginPath();
          ctx.arc(gx, gy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Editorial double hairline frame
    const inset = Math.round(20 * S);
    ctx.strokeStyle = 'rgba(26, 26, 26, 0.18)';
    ctx.lineWidth = Math.max(1, 1.4 * S);
    ctx.strokeRect(inset, inset, width - inset * 2, height - inset * 2);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(inset, inset, Math.round(92 * S), Math.max(3, 5 * S));
    ctx.fillStyle = palette.accent2;
    ctx.fillRect(inset + Math.round(98 * S), inset, Math.round(36 * S), Math.max(3, 5 * S));
    return;
  }

  if (bgStyle === 'starfield_cosmos') {
    // Deep cosmos gradient + nebula clouds + twinkling deterministic starfield
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#070B1E');
    bgGrad.addColorStop(0.5, '#0D1536');
    bgGrad.addColorStop(1, '#121034');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    const neb1 = ctx.createRadialGradient(
      width * (0.2 + 0.03 * Math.sin(tSec * 0.3)),
      height * 0.25,
      10,
      width * 0.2,
      height * 0.25,
      width * 0.45,
    );
    neb1.addColorStop(0, hexToRgba(palette.accent, 0.22));
    neb1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neb1;
    ctx.fillRect(0, 0, width, height);

    const neb2 = ctx.createRadialGradient(
      width * (0.82 - 0.02 * Math.cos(tSec * 0.25)),
      height * 0.78,
      10,
      width * 0.82,
      height * 0.78,
      width * 0.48,
    );
    neb2.addColorStop(0, hexToRgba('#EC4899', 0.16));
    neb2.addColorStop(0.5, hexToRgba(palette.accent2, 0.09));
    neb2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neb2;
    ctx.fillRect(0, 0, width, height);

    // Subtle cosmic rings in corners
    ctx.save();
    ctx.strokeStyle = hexToRgba(palette.accent, 0.14);
    ctx.lineWidth = 1.5 * S;
    ctx.beginPath();
    ctx.arc(width * 0.94, height * 0.12, 160 * S, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(width * 0.05, height * 0.92, 120 * S, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    const rand = mulberry32(seed + 77);
    const starCount = 72;
    for (let i = 0; i < starCount; i++) {
      const sx = rand() * width;
      const sy = rand() * height;
      const baseR = (0.7 + rand() * 1.9) * S;
      const phase = rand() * Math.PI * 2;
      const speed = 1.1 + rand() * 2.2;
      const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(tSec * speed + phase));
      ctx.fillStyle = i % 9 === 0 ? hexToRgba(palette.accent2, twinkle) : `rgba(248, 250, 252, ${twinkle * 0.85})`;
      ctx.beginPath();
      ctx.arc(sx, sy, baseR, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  if (bgStyle === 'blueprint_grid') {
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.45,
      30,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.72,
    );
    grad.addColorStop(0, '#131D2D');
    grad.addColorStop(1, '#0B0F15');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    const step = Math.round(40 * S);
    ctx.lineWidth = Math.max(1, S);
    for (let x = 0; x < width; x += step) {
      ctx.strokeStyle = x % (step * 4) === 0 ? 'rgba(56, 189, 248, 0.13)' : 'rgba(56, 189, 248, 0.05)';
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += step) {
      ctx.strokeStyle = y % (step * 4) === 0 ? 'rgba(56, 189, 248, 0.13)' : 'rgba(56, 189, 248, 0.05)';
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Traveling blueprint scan pulse
    const scanY = ((tSec * 72 * S) % (height + 160 * S)) - 80 * S;
    const scanGrad = ctx.createLinearGradient(0, scanY - 50 * S, 0, scanY + 50 * S);
    scanGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
    scanGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.075)');
    scanGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = scanGrad;
    ctx.fillRect(0, scanY - 50 * S, width, 100 * S);

    // Corner engineering brackets
    const m = Math.round(22 * S);
    const bl = Math.round(22 * S);
    ctx.strokeStyle = hexToRgba(palette.accent, 0.55);
    ctx.lineWidth = Math.max(1.5, 2 * S);
    const corners: Array<[number, number, number, number]> = [
      [m, m, 1, 1],
      [width - m, m, -1, 1],
      [m, height - m, 1, -1],
      [width - m, height - m, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx, cy + dy * bl);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + dx * bl, cy);
      ctx.stroke();
    }
    return;
  }

  if (bgStyle === 'cartesian_slate') {
    const grad = ctx.createRadialGradient(
      width * 0.52,
      height * 0.5,
      20,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.75,
    );
    grad.addColorStop(0, '#101E33');
    grad.addColorStop(1, '#070D17');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    const cell = Math.round(48 * S);
    ctx.strokeStyle = 'rgba(88, 196, 221, 0.08)';
    ctx.lineWidth = Math.max(1, S);
    for (let x = 0; x <= width; x += cell) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y <= height; y += cell) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Subtle glowing gold/teal ambient math orbs
    const g1 = ctx.createRadialGradient(width * 0.84, height * 0.18, 5, width * 0.84, height * 0.18, 220 * S);
    g1.addColorStop(0, hexToRgba(palette.accent2, 0.14));
    g1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, width, height);
    return;
  }

  if (bgStyle === 'noir_spotlight') {
    ctx.fillStyle = '#08090D';
    ctx.fillRect(0, 0, width, height);

    // Volumetric top spotlight cone
    const coneX = width * (0.5 + 0.04 * Math.sin(tSec * 0.45));
    const spot = ctx.createRadialGradient(coneX, -height * 0.05, 10, coneX, height * 0.35, Math.max(width, height) * 0.78);
    spot.addColorStop(0, 'rgba(255, 240, 225, 0.15)');
    spot.addColorStop(0.45, hexToRgba(palette.accent, 0.08));
    spot.addColorStop(1, 'rgba(8, 9, 13, 0)');
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, width, height);

    // 3D perspective floor grid receding toward horizon
    const horizonY = height * 0.64;
    ctx.save();
    ctx.strokeStyle = hexToRgba(palette.accent, 0.16);
    ctx.lineWidth = Math.max(1, 1.1 * S);
    const cols = 14;
    for (let i = -cols; i <= cols; i++) {
      const topX = width * 0.5 + i * (width * 0.045);
      const botX = width * 0.5 + i * (width * 0.19);
      ctx.beginPath();
      ctx.moveTo(topX, horizonY);
      ctx.lineTo(botX, height);
      ctx.stroke();
    }
    const rows = 9;
    const scrollOffset = (tSec * 0.35) % 1;
    for (let r = 0; r < rows; r++) {
      const depth = ((r + scrollOffset) / rows) ** 1.8;
      const py = lerp(horizonY, height, depth);
      ctx.strokeStyle = hexToRgba(palette.accent, 0.06 + depth * 0.16);
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
      ctx.stroke();
    }
    ctx.restore();

    // Crimson top dossier rule
    ctx.fillStyle = palette.accent;
    ctx.fillRect(0, 0, width, Math.max(3, 4 * S));
    return;
  }

  // shorts_kinetic: high-contrast warm cream + Signal Orange energy
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#FFFDF9');
  bgGrad.addColorStop(1, '#F8F0E5');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  const dotStep = Math.round(34 * S);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.06)';
  for (let x = dotStep; x < width; x += dotStep) {
    for (let y = dotStep; y < height; y += dotStep) {
      ctx.beginPath();
      ctx.arc(x, y, 1.2 * S, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Signal Orange architectural corner bloom
  const bloom = ctx.createRadialGradient(width * 0.92, height * 0.08, 10, width * 0.92, height * 0.08, Math.min(width, height) * 0.55);
  bloom.addColorStop(0, hexToRgba(palette.accent, 0.16));
  bloom.addColorStop(1, 'rgba(255, 90, 31, 0)');
  ctx.fillStyle = bloom;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, 0, width, Math.max(5, 7 * S));
}

// ============================================================================
// Common Scene Header Renderer (Dynamic Safe-Area Allocation -> Zero Overlap)
// ============================================================================

interface LayoutStage {
  padX: number;
  padTop: number;
  padBottom: number;
  contentW: number;
  stageX: number;
  stageY: number;
  stageW: number;
  stageH: number;
  S: number;
  isPortrait: boolean;
  accent: string;
  accent2: string;
  lightTheme: boolean;
}

function drawSceneHeader(
  ctx: CanvasRenderingContext2D,
  scene: ExplainerScene,
  preset: ExplainerStylePreset,
  width: number,
  height: number,
  sceneIdx: number,
  sceneCount: number,
  localT: number,
  collectBoxes?: TextBox[],
): LayoutStage {
  const isPortrait = height > width;
  const S = Math.min(width, height) / 720;
  const padX = Math.round(width * (isPortrait ? 0.068 : 0.062));
  const padTop = Math.round(height * (isPortrait ? 0.056 : 0.066));
  const padBottom = Math.round(height * (isPortrait ? 0.066 : 0.072));
  const contentW = width - padX * 2;
  const accent = scene.accentColor || preset.palette.accent;
  const accent2 = preset.palette.accent2;
  const lightTheme = isLightHex(preset.palette.bg);

  const pEyebrow = easeOutCubic(localT / 0.35);
  const pTitle = easeOutCubic((localT - 0.06) / 0.42);
  const pSub = easeOutCubic((localT - 0.16) / 0.42);

  let cursorY = padTop;

  // Top bar: Eyebrow pill (left) + scene index chip (right)
  const eyebrowText = (scene.eyebrow || `CẢNH ${sceneIdx + 1}`).toUpperCase();
  const chipFs = Math.max(15, Math.round((isPortrait ? 18 : 16) * S));
  const idxText = `${String(sceneIdx + 1).padStart(2, '0')} / ${String(sceneCount).padStart(2, '0')}`;

  ctx.save();
  ctx.font = `700 ${chipFs}px ${preset.typography.monoFont}`;
  const idxW = ctx.measureText(idxText).width + 24 * S;
  const maxEyebrowW = Math.max(120, contentW - idxW - 18 * S);
  const rawEyebrowW = Math.min(maxEyebrowW, ctx.measureText(eyebrowText).width + 28 * S);
  const pillH = Math.round(chipFs * 1.9);

  // Eyebrow pill background
  const pillX = padX;
  const pillY = cursorY + (1 - pEyebrow) * 10 * S;
  ctx.globalAlpha = pEyebrow;
  roundRectPath(ctx, pillX, pillY, rawEyebrowW, pillH, 8 * S);
  ctx.fillStyle = hexToRgba(accent, lightTheme ? 0.13 : 0.2);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(accent, lightTheme ? 0.45 : 0.65);
  ctx.lineWidth = Math.max(1, 1.4 * S);
  ctx.stroke();

  // Small pulse dot inside eyebrow pill
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(pillX + 12 * S, pillY + pillH / 2, 4 * S, 0, Math.PI * 2);
  ctx.fill();

  drawSingleLineFit(ctx, eyebrowText, {
    id: `sc${sceneIdx}_eyebrow`,
    x: pillX + 22 * S,
    y: pillY + pillH / 2,
    maxWidth: rawEyebrowW - 30 * S,
    fontSize: chipFs,
    minFontSize: 13.5,
    fontWeight: 700,
    fontFamily: preset.typography.monoFont,
    color: lightTheme ? accent : preset.palette.ink,
    baseline: 'middle',
    collectBoxes,
  });

  // Scene counter badge on right
  const idxX = width - padX - idxW;
  roundRectPath(ctx, idxX, pillY, idxW, pillH, 8 * S);
  ctx.fillStyle = lightTheme ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.08)';
  ctx.fill();
  drawSingleLineFit(ctx, idxText, {
    id: `sc${sceneIdx}_idx`,
    x: idxX + idxW / 2,
    y: pillY + pillH / 2,
    maxWidth: idxW - 12 * S,
    fontSize: chipFs,
    minFontSize: 13.5,
    fontWeight: 700,
    fontFamily: preset.typography.monoFont,
    color: preset.palette.muted,
    align: 'center',
    baseline: 'middle',
    collectBoxes,
  });
  ctx.restore();

  cursorY += pillH + Math.round(14 * S);

  // Skip standard header title on hook_kinetic (it draws its own monumental hero layout)
  if (scene.templateId !== 'hook_kinetic') {
    const titleFs = Math.round((isPortrait ? 38 : 34) * S);
    const titleRes = drawWrappedText(ctx, scene.title, {
      id: `sc${sceneIdx}_title`,
      x: padX,
      y: cursorY + (1 - pTitle) * 14 * S,
      maxWidth: contentW,
      fontSize: titleFs,
      fontWeight: 800,
      fontFamily: preset.typography.displayFont,
      color: preset.palette.ink,
      lineHeight: 1.18,
      maxLines: 2,
      alpha: pTitle,
      collectBoxes,
    });
    cursorY = titleRes.bottomY + Math.round(8 * S);

    if (scene.subtitle.trim()) {
      const subFs = Math.round((isPortrait ? 20 : 18) * S);
      const subRes = drawWrappedText(ctx, scene.subtitle, {
        id: `sc${sceneIdx}_subtitle`,
        x: padX,
        y: cursorY + (1 - pSub) * 10 * S,
        maxWidth: contentW,
        fontSize: subFs,
        fontWeight: 500,
        fontFamily: preset.typography.bodyFont,
        color: preset.palette.muted,
        lineHeight: 1.3,
        maxLines: 1,
        alpha: pSub,
        collectBoxes,
      });
      cursorY = subRes.bottomY + Math.round(10 * S);
    }

    // Accent sweep hairline beneath header
    const ruleW = Math.round(110 * S * easeOutCubic(localT / 0.5));
    ctx.fillStyle = accent;
    ctx.fillRect(padX, cursorY, ruleW, Math.max(2.5, 3.5 * S));
    cursorY += Math.round(18 * S);
  }

  const stageH = Math.max(160, height - padBottom - cursorY);

  return {
    padX,
    padTop,
    padBottom,
    contentW,
    stageX: padX,
    stageY: cursorY,
    stageW: contentW,
    stageH,
    S,
    isPortrait,
    accent,
    accent2,
    lightTheme,
  };
}

// ============================================================================
// 12 Distinct Deterministic Animated Scene Template Renderers
// ============================================================================

function renderHookKinetic(
  ctx: CanvasRenderingContext2D,
  scene: ExplainerScene,
  preset: ExplainerStylePreset,
  layout: LayoutStage,
  localT: number,
  sceneIdx: number,
  collectBoxes?: TextBox[],
): void {
  const { stageX, stageY, stageW, stageH, S, isPortrait, accent, accent2, lightTheme } = layout;
  const pTitle = springOut(localT / 0.65);
  const pSub = easeOutCubic((localT - 0.18) / 0.45);
  const pMetric = springOut((localT - 0.25) / 0.6);

  const hasMetric = Boolean(scene.metricValue?.trim() || scene.metricLabel?.trim());
  const centerX = stageX + stageW / 2;
  let y = stageY + stageH * (hasMetric ? 0.1 : 0.22);

  // Decorative animated editorial highlight sweep behind headline
  const sweepP = easeOutQuart((localT - 0.15) / 0.55);
  const titleFs = Math.round((isPortrait ? 52 : 56) * S);

  ctx.save();
  const scale = lerp(0.92, 1.0, pTitle);
  ctx.translate(centerX, y + titleFs);
  ctx.scale(scale, scale);
  ctx.translate(-centerX, -(y + titleFs));

  // Highlight bar behind bottom of headline
  if (sweepP > 0.02) {
    const barW = stageW * 0.46 * sweepP;
    ctx.fillStyle = hexToRgba(preset.id === 'vox_editorial' ? accent2 : accent, lightTheme ? 0.24 : 0.26);
    roundRectPath(ctx, centerX - barW / 2, y + titleFs * 0.92, barW, 18 * S, 6 * S);
    ctx.fill();
  }
  ctx.restore();

  const titleRes = drawWrappedText(ctx, scene.title, {
    id: `sc${sceneIdx}_hook_title`,
    x: centerX,
    y,
    maxWidth: stageW * 0.94,
    fontSize: titleFs,
    fontWeight: 900,
    fontFamily: preset.typography.displayFont,
    color: preset.palette.ink,
    lineHeight: 1.14,
    maxLines: isPortrait ? 4 : 3,
    align: 'center',
    alpha: clamp01(localT / 0.28),
    collectBoxes,
  });
  y = titleRes.bottomY + Math.round(22 * S);

  if (scene.subtitle.trim()) {
    const subRes = drawWrappedText(ctx, scene.subtitle, {
      id: `sc${sceneIdx}_hook_sub`,
      x: centerX,
      y: y + (1 - pSub) * 14 * S,
      maxWidth: stageW * 0.82,
      fontSize: Math.round((isPortrait ? 24 : 23) * S),
      fontWeight: 500,
      fontFamily: preset.typography.bodyFont,
      color: preset.palette.muted,
      lineHeight: 1.32,
      maxLines: 2,
      align: 'center',
      alpha: pSub,
      collectBoxes,
    });
    y = subRes.bottomY + Math.round(26 * S);
  }

  // Animated Hero KPI Metric Card
  if (hasMetric) {
    const cardW = Math.min(stageW * (isPortrait ? 0.88 : 0.56), 540 * S);
    const cardH = Math.round((isPortrait ? 142 : 126) * S);
    const cardX = centerX - cardW / 2;
    const cardY = Math.min(stageY + stageH - cardH - 12 * S, y + (1 - pMetric) * 24 * S);

    ctx.save();
    ctx.globalAlpha = clamp01(pMetric);
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 18 * S);
    ctx.fillStyle = lightTheme ? '#FFFFFF' : hexToRgba(preset.palette.surface, 0.92);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(accent, 0.65);
    ctx.lineWidth = Math.max(2, 2.5 * S);
    ctx.stroke();

    // Accent vertical pill bar on left edge of metric card
    roundRectPath(ctx, cardX + 12 * S, cardY + 18 * S, 6 * S, cardH - 36 * S, 3 * S);
    ctx.fillStyle = accent;
    ctx.fill();

    const animatedVal = formatAnimatedNumericString(
      scene.metricValue || '60 FPS',
      clamp01((localT - 0.25) / 1.1),
    );
    drawSingleLineFit(ctx, (scene.metricLabel || 'CHỈ SỐ NỔI BẬT').toUpperCase(), {
      id: `sc${sceneIdx}_hook_mlabel`,
      x: cardX + 34 * S,
      y: cardY + 24 * S,
      maxWidth: cardW - 54 * S,
      fontSize: Math.round(16 * S),
      fontWeight: 700,
      fontFamily: preset.typography.monoFont,
      color: preset.palette.muted,
      collectBoxes,
    });
    drawSingleLineFit(ctx, animatedVal, {
      id: `sc${sceneIdx}_hook_mval`,
      x: cardX + 34 * S,
      y: cardY + 52 * S,
      maxWidth: cardW - 54 * S,
      fontSize: Math.round((isPortrait ? 44 : 46) * S),
      fontWeight: 900,
      fontFamily: preset.typography.displayFont,
      color: accent,
      collectBoxes,
    });
    ctx.restore();
  } else if (scene.bullets.length > 0) {
    const items = scene.bullets.slice(0, 3);
    const pillH = Math.round(44 * S);
    const gap = Math.round(12 * S);
    for (let i = 0; i < items.length; i++) {
      const pi = easeOutCubic((localT - 0.28 - i * 0.12) / 0.35);
      const py = y + i * (pillH + gap);
      if (py + pillH > stageY + stageH) break;
      const pw = Math.min(stageW * 0.84, 620 * S);
      const px = centerX - pw / 2;
      ctx.save();
      ctx.globalAlpha = pi;
      roundRectPath(ctx, px, py, pw, pillH, 12 * S);
      ctx.fillStyle = lightTheme ? '#FFFFFF' : hexToRgba(preset.palette.surface, 0.85);
      ctx.fill();
      ctx.strokeStyle = hexToRgba(accent, 0.35);
      ctx.lineWidth = Math.max(1, 1.5 * S);
      ctx.stroke();
      drawSingleLineFit(ctx, items[i]!, {
        id: `sc${sceneIdx}_hook_b${i}`,
        x: centerX,
        y: py + pillH / 2,
        maxWidth: pw - 32 * S,
        fontSize: Math.round(19 * S),
        fontWeight: 600,
        fontFamily: preset.typography.bodyFont,
        color: preset.palette.ink,
        align: 'center',
        baseline: 'middle',
        collectBoxes,
      });
      ctx.restore();
    }
  }
}

function renderVoxMapPins(
  ctx: CanvasRenderingContext2D,
  scene: ExplainerScene,
  preset: ExplainerStylePreset,
  layout: LayoutStage,
  localT: number,
  sceneIdx: number,
  collectBoxes?: TextBox[],
): void {
  const { stageX, stageY, stageW, stageH, S, accent, accent2, lightTheme } = layout;
  const pins =
    scene.data.mapPins && scene.data.mapPins.length > 0
      ? scene.data.mapPins.slice(0, 5)
      : [
          { label: 'Hà Nội', sublabel: 'Điểm nút 1', x: 30, y: 38, value: 'Hub #1', primary: true },
          { label: 'TP.HCM', sublabel: 'Điểm nút 2', x: 52, y: 66, value: '+42%' },
          { label: 'Tokyo', sublabel: 'Đối tác', x: 78, y: 34, value: 'R&D' },
        ];

  // Map Frame Container
  roundRectPath(ctx, stageX, stageY, stageW, stageH, 16 * S);
  ctx.fillStyle = lightTheme ? hexToRgba('#E6DEC8', 0.65) : hexToRgba(preset.palette.surface, 0.86);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(preset.palette.ink, lightTheme ? 0.2 : 0.16);
  ctx.lineWidth = Math.max(1.2, 1.8 * S);
  ctx.stroke();

  ctx.save();
  roundRectPath(ctx, stageX, stageY, stageW, stageH, 16 * S);
  ctx.clip();

  // Graticule latitude/longitude grid lines
  ctx.strokeStyle = hexToRgba(preset.palette.ink, lightTheme ? 0.09 : 0.1);
  ctx.lineWidth = Math.max(1, S);
  for (let i = 1; i < 6; i++) {
    const gy = stageY + (stageH * i) / 6;
    ctx.beginPath();
    ctx.moveTo(stageX, gy);
    ctx.lineTo(stageX + stageW, gy);
    ctx.stroke();
  }
  for (let i = 1; i < 8; i++) {
    const gx = stageX + (stageW * i) / 8;
    ctx.beginPath();
    ctx.moveTo(gx, stageY);
    ctx.lineTo(gx, stageY + stageH);
    ctx.stroke();
  }

  // Stylized procedural vector landmass blobs (deterministic from scene.seed)
  const blobs: Array<[number, number, number, number]> = [
    [0.24, 0.42, 0.22, 0.24],
    [0.54, 0.34, 0.24, 0.22],
    [0.74, 0.56, 0.2, 0.24],
    [0.36, 0.72, 0.18, 0.16],
  ];
  ctx.fillStyle = lightTheme ? 'rgba(148, 134, 110, 0.25)' : hexToRgba(accent, 0.12);
  ctx.strokeStyle = lightTheme ? 'rgba(92, 84, 73, 0.26)' : hexToRgba(accent, 0.26);
  ctx.lineWidth = Math.max(1, 1.4 * S);
  for (let b = 0; b < blobs.length; b++) {
    const [bx, by, rx, ry] = blobs[b]!;
    ctx.beginPath();
    const steps = 22;
    for (let k = 0; k <= steps; k++) {
      const ang = (k / steps) * Math.PI * 2;
      const n = valueNoise2D(Math.cos(ang) * 1.4 + b * 3, Math.sin(ang) * 1.4 + b * 2, scene.seed);
      const radScale = 0.75 + n * 0.45;
      const px = stageX + bx * stageW + Math.cos(ang) * rx * stageW * radScale;
      const py = stageY + by * stageH + Math.sin(ang) * ry * stageH * radScale;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Map pin screen coordinates inside safe inner box so labels never clip
  const innerPadX = Math.max(92 * S, stageW * 0.14);
  const innerPadY = Math.max(66 * S, stageH * 0.16);
  const pts = pins.map((p) => ({
    pin: p,
    px: stageX + innerPadX + (clamp01(p.x / 100) * (stageW - innerPadX * 2)),
    py: stageY + innerPadY + (clamp01(p.y / 100) * (stageH - innerPadY * 2)),
  }));

  // Draw animated curved flight arcs between primary/consecutive pins
  const primaryIdx = Math.max(0, pts.findIndex((p) => p.pin.primary));
  const origin = pts[primaryIdx]!;
  for (let i = 0; i < pts.length; i++) {
    if (i === primaryIdx) continue;
    const target = pts[i]!;
    const arcP = easeOutCubic((localT - 0.35 - i * 0.12) / 0.65);
    if (arcP <= 0.01) continue;

    const midX = (origin.px + target.px) / 2;
    const midY = Math.min(origin.py, target.py) - Math.max(42 * S, Math.abs(origin.px - target.px) * 0.18);

    ctx.save();
    ctx.strokeStyle = hexToRgba(accent, 0.78);
    ctx.lineWidth = Math.max(2, 2.8 * S);
    ctx.setLineDash([8 * S, 6 * S]);
    ctx.beginPath();
    const segs = 28;
    const maxSeg = Math.max(1, Math.floor(segs * arcP));
    for (let s = 0; s <= maxSeg; s++) {
      const u = s / segs;
      const x = (1 - u) * (1 - u) * origin.px + 2 * (1 - u) * u * midX + u * u * target.px;
      const y = (1 - u) * (1 - u) * origin.py + 2 * (1 - u) * u * midY + u * u * target.py;
      if (s === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Traveling glowing packet dot along completed arc
    const travel = ((localT * 0.55 + i * 0.27) % 1);
    const tx = (1 - travel) * (1 - travel) * origin.px + 2 * (1 - travel) * travel * midX + travel * travel * target.px;
    const ty = (1 - travel) * (1 - travel) * origin.py + 2 * (1 - travel) * travel * midY + travel * travel * target.py;
    ctx.setLineDash([]);
    ctx.fillStyle = accent2;
    ctx.beginPath();
    ctx.arc(tx, ty, 5 * S, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Draw pins + collision-avoided pill cards
  const placedRects: Array<{ x: number; y: number; w: number; h: number }> = [];
  for (let i = 0; i < pts.length; i++) {
    const { pin, px, py } = pts[i]!;
    const pPin = springOut((localT - 0.12 - i * 0.14) / 0.45);
    if (pPin <= 0.02) continue;

    // Sonar pulse ring on primary pin
    if (pin.primary) {
      const pulse = (localT * 0.85) % 1;
      ctx.strokeStyle = hexToRgba(accent, (1 - pulse) * 0.75);
      ctx.lineWidth = Math.max(1.5, 2.4 * S);
      ctx.beginPath();
      ctx.arc(px, py, (10 + pulse * 32) * S, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Pin dot
    ctx.fillStyle = pin.primary ? accent : accent2;
    ctx.beginPath();
    ctx.arc(px, py, (pin.primary ? 9.5 : 7.5) * S * clamp01(pPin), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = lightTheme ? '#FFFFFF' : '#0B1026';
    ctx.lineWidth = Math.max(2, 2.5 * S);
    ctx.stroke();

    // Compute clean pill position with overlap avoidance
    const cardW = Math.round(176 * S);
    const cardH = Math.round((pin.value ? 52 : 36) * S);
    let cx = px - cardW / 2;
    let cy = py - cardH - 16 * S;
    cx = Math.max(stageX + 12 * S, Math.min(stageX + stageW - cardW - 12 * S, cx));
    cy = Math.max(stageY + 12 * S, Math.min(stageY + stageH - cardH - 12 * S, cy));

    // Push away if overlapping an earlier pin card
    for (let attempt = 0; attempt < 6; attempt++) {
      const collides = placedRects.some(
        (r) => cx < r.x + r.w + 8 && cx + cardW + 8 > r.x && cy < r.y + r.h + 8 && cy + cardH + 8 > r.y,
      );
      if (!collides) break;
      cy = attempt % 2 === 0 ? py + 16 * S : cy + cardH + 10 * S;
      cy = Math.max(stageY + 12 * S, Math.min(stageY + stageH - cardH - 12 * S, cy));
    }
    placedRects.push({ x: cx, y: cy, w: cardW, h: cardH });

    ctx.save();
    ctx.globalAlpha = clamp01(pPin);
    roundRectPath(ctx, cx, cy, cardW, cardH, 10 * S);
    ctx.fillStyle = lightTheme ? 'rgba(255, 255, 255, 0.94)' : 'rgba(15, 23, 42, 0.92)';
    ctx.fill();
    ctx.strokeStyle = pin.primary ? accent : hexToRgba(preset.palette.ink, 0.22);
    ctx.lineWidth = Math.max(1.2, 1.8 * S);
    ctx.stroke();

    drawSingleLineFit(ctx, pin.label, {
      id: `sc${sceneIdx}_pin_${i}`,
      x: cx + 12 * S,
      y: cy + 8 * S,
      maxWidth: cardW - 24 * S,
      fontSize: Math.round(16 * S),
      minFontSize: 13.5,
      fontWeight: 700,
      fontFamily: preset.typography.bodyFont,
      color: preset.palette.ink,
      collectBoxes,
    });
    if (pin.value) {
      drawSingleLineFit(ctx, pin.value, {
        id: `sc${sceneIdx}_pinv_${i}`,
        x: cx + 12 * S,
        y: cy + 28 * S,
        maxWidth: cardW - 24 * S,
        fontSize: Math.round(14.5 * S),
        minFontSize: 13,
        fontWeight: 700,
        fontFamily: preset.typography.monoFont,
        color: pin.primary ? accent : accent2,
        collectBoxes,
      });
    }
    ctx.restore();
  }

  ctx.restore();
}

function renderKurzgesagtOrbit(
  ctx: CanvasRenderingContext2D,
  scene: ExplainerScene,
  preset: ExplainerStylePreset,
  layout: LayoutStage,
  localT: number,
  sceneIdx: number,
  collectBoxes?: TextBox[],
): void {
  const { stageX, stageY, stageW, stageH, S, isPortrait, accent, accent2, lightTheme } = layout;
  const items =
    scene.data.orbitItems && scene.data.orbitItems.length > 0
      ? scene.data.orbitItems.slice(0, 4)
      : [
          { label: 'Lớp cốt lõi', sublabel: 'Tầng 1', radiusPct: 45 },
          { label: 'Lớp tương tác', sublabel: 'Tầng 2', radiusPct: 70 },
          { label: 'Lớp mở rộng', sublabel: 'Tầng 3', radiusPct: 92 },
        ];

  const orbitPalette = [accent, accent2, '#EC4899', '#34D399'];

  // Split stage into orbital visual area + clean legend column so labels NEVER collide!
  const orbAreaW = isPortrait ? stageW : stageW * 0.58;
  const orbAreaH = isPortrait ? stageH * 0.58 : stageH;
  const cx = stageX + orbAreaW / 2;
  const cy = stageY + orbAreaH / 2;
  const maxR = Math.min(orbAreaW, orbAreaH) * 0.43;

  // Draw concentric orbital tracks & glowing orbiting planets
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    const frac = clamp01((item.radiusPct ?? 40 + i * 24) / 100);
    const r = Math.max(maxR * 0.36, maxR * frac);
    const col = item.color || orbitPalette[i % orbitPalette.length]!;
    const pRing = easeOutCubic((localT - i * 0.1) / 0.55);

    ctx.save();
    ctx.globalAlpha = pRing;
    ctx.strokeStyle = hexToRgba(col, lightTheme ? 0.36 : 0.42);
    ctx.lineWidth = Math.max(1.5, 2.2 * S);
    ctx.setLineDash([7 * S, 6 * S]);
    ctx.beginPath();
    ctx.arc(cx, cy, r * pRing, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Orbiting satellite node
    const baseAngle = -Math.PI / 3 + i * 2.15;
    const angSpeed = (0.52 - i * 0.09) * (i % 2 === 0 ? 1 : -1);
    const ang = baseAngle + localT * angSpeed;
    const px = cx + Math.cos(ang) * r;
    const py = cy + Math.sin(ang) * r;

    // Glow halo
    const glow = ctx.createRadialGradient(px, py, 2, px, py, 28 * S);
    glow.addColorStop(0, hexToRgba(col, 0.55));
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(px, py, 28 * S, 0, Math.PI * 2);
    ctx.fill();

    // Planet sphere
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(px, py, 14 * S, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = lightTheme ? '#FFFFFF' : '#0B1026';
    ctx.lineWidth = Math.max(2, 2.5 * S);
    ctx.stroke();

    // Index digit inside planet
    drawSingleLineFit(ctx, String(i + 1), {
      id: `sc${sceneIdx}_orb_num_${i}`,
      x: px,
      y: py,
      maxWidth: 20 * S,
      fontSize: Math.round(14 * S),
      minFontSize: 13,
      fontWeight: 800,
      fontFamily: preset.typography.monoFont,
      color: '#0B1026',
      align: 'center',
      baseline: 'middle',
      collectBoxes,
    });
    ctx.restore();
  }

  // Central Core Sphere with breathing halo
  const coreP = springOut(localT / 0.55);
  const coreR = Math.max(42 * S, maxR * 0.28) * (1 + 0.03 * Math.sin(localT * 2.6)) * coreP;
  const coreGlow = ctx.createRadialGradient(cx, cy, coreR * 0.2, cx, cy, coreR * 1.9);
  coreGlow.addColorStop(0, hexToRgba(accent, 0.55));
  coreGlow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = coreGlow;
  ctx.beginPath();
  ctx.arc(cx, cy, coreR * 1.9, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = Math.max(2, 3 * S);
  ctx.stroke();

  drawSingleLineFit(ctx, scene.data.orbitCenterLabel || 'LÕI TRUNG TÂM', {
    id: `sc${sceneIdx}_orb_center`,
    x: cx,
    y: cy,
    maxWidth: coreR * 1.72,
    fontSize: Math.round(17 * S),
    minFontSize: 13.5,
    fontWeight: 800,
    fontFamily: preset.typography.displayFont,
    color: isLightHex(accent) ? '#0F172A' : '#FFFFFF',
    align: 'center',
    baseline: 'middle',
    collectBoxes,
  });

  // Clean non-overlapping Legend Stack (right side on 16:9, bottom on 9:16)
  const legX = isPortrait ? stageX : stageX + orbAreaW + 18 * S;
  const legY = isPortrait ? stageY + orbAreaH + 14 * S : stageY + 18 * S;
  const legW = isPortrait ? stageW : stageW - orbAreaW - 18 * S;
  const legAvailH = isPortrait ? stageH - orbAreaH - 14 * S : stageH - 36 * S;
  const gap = Math.round(12 * S);
  const cardH = Math.min(Math.round(92 * S), Math.floor((legAvailH - gap * (items.length - 1)) / items.length));

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const col = item.color || orbitPalette[i % orbitPalette.length]!;
    const pCard = easeOutCubic((localT - 0.18 - i * 0.12) / 0.4);
    const cyCard = legY + i * (cardH + gap) + (1 - pCard) * 14 * S;

    ctx.save();
    ctx.globalAlpha = pCard;
    roundRectPath(ctx, legX, cyCard, legW, cardH, 12 * S);
    ctx.fillStyle = lightTheme ? 'rgba(255, 255, 255, 0.92)' : hexToRgba(preset.palette.surface, 0.88);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(col, 0.55);
    ctx.lineWidth = Math.max(1.5, 2 * S);
    ctx.stroke();

    // Color orb dot
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(legX + 22 * S, cyCard + cardH / 2, 10 * S, 0, Math.PI * 2);
    ctx.fill();

    drawSingleLineFit(ctx, `${i + 1}. ${item.label}`, {
      id: `sc${sceneIdx}_orbleg_${i}`,
      x: legX + 44 * S,
      y: cyCard + (item.sublabel ? cardH * 0.34 : cardH * 0.5),
      maxWidth: legW - 58 * S,
      fontSize: Math.round(19 * S),
      minFontSize: 14,
      fontWeight: 700,
      fontFamily: preset.typography.displayFont,
      color: preset.palette.ink,
      baseline: 'middle',
      collectBoxes,
    });
    if (item.sublabel) {
      drawSingleLineFit(ctx, item.sublabel, {
        id: `sc${sceneIdx}_orbsub_${i}`,
        x: legX + 44 * S,
        y: cyCard + cardH * 0.68,
        maxWidth: legW - 58 * S,
        fontSize: Math.round(15 * S),
        minFontSize: 13.5,
        fontWeight: 500,
        fontFamily: preset.typography.bodyFont,
        color: preset.palette.muted,
        baseline: 'middle',
        collectBoxes,
      });
    }
    ctx.restore();
  }
}

function renderSystemArchFlow(
  ctx: CanvasRenderingContext2D,
  scene: ExplainerScene,
  preset: ExplainerStylePreset,
  layout: LayoutStage,
  localT: number,
  sceneIdx: number,
  collectBoxes?: TextBox[],
): void {
  const { stageX, stageY, stageW, stageH, S, isPortrait, accent, accent2, lightTheme } = layout;
  const nodes =
    scene.data.nodes && scene.data.nodes.length > 0
      ? scene.data.nodes.slice(0, 6)
      : [
          { id: 'in', label: 'Đầu vào', sublabel: 'Request', x: 18, y: 50, tier: 'client' as const },
          { id: 'core', label: 'Xử lý chính', sublabel: 'Engine 60fps', x: 50, y: 34, tier: 'ai' as const },
          { id: 'cache', label: 'Cache / DB', sublabel: 'SQLite', x: 50, y: 74, tier: 'data' as const },
          { id: 'out', label: 'Đầu ra', sublabel: 'MP4 H.264', x: 82, y: 50, tier: 'service' as const },
        ];
  const edges = scene.data.edges ?? [];

  const tierColors: Record<string, string> = {
    client: '#38BDF8',
    edge: '#F59E0B',
    service: accent,
    data: accent2,
    ai: '#A855F7',
  };

  // Compute safe node card dimensions & screen positions
  const cardW = isPortrait
    ? Math.min(stageW * 0.44, 240 * S)
    : Math.min(stageW * 0.23, 232 * S);
  const cardH = Math.round((isPortrait ? 78 : 82) * S);

  const posMap = new Map<string, { cx: number; cy: number; x: number; y: number }>();

  if (isPortrait) {
    // Clean vertical zigzag layout for 9:16 portrait so nodes NEVER overlap
    const rowStep = (stageH - cardH) / Math.max(1, nodes.length - 1);
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!;
      const colFrac = nodes.length <= 4 ? (i % 2 === 0 ? 0.28 : 0.72) : (i % 2 === 0 ? 0.27 : 0.73);
      const cx = stageX + stageW * colFrac;
      const cy = stageY + cardH / 2 + i * rowStep;
      posMap.set(n.id, { cx, cy, x: cx - cardW / 2, y: cy - cardH / 2 });
    }
  } else {
    const padXIn = cardW / 2 + 12 * S;
    const padYIn = cardH / 2 + 16 * S;
    const placed: Array<{ cx: number; cy: number }> = [];
    for (const n of nodes) {
      let cx = stageX + padXIn + clamp01((n.x - 10) / 80) * Math.max(40, stageW - padXIn * 2);
      let cy = stageY + padYIn + clamp01((n.y - 12) / 76) * Math.max(40, stageH - padYIn * 2);
      // Gentle collision push if two nodes are too close
      for (const prev of placed) {
        const dx = cx - prev.cx;
        const dy = cy - prev.cy;
        if (Math.abs(dx) < cardW + 14 * S && Math.abs(dy) < cardH + 14 * S) {
          cy = dy >= 0 ? Math.min(stageY + stageH - padYIn, prev.cy + cardH + 18 * S) : Math.max(stageY + padYIn, prev.cy - cardH - 18 * S);
        }
      }
      placed.push({ cx, cy });
      posMap.set(n.id, { cx, cy, x: cx - cardW / 2, y: cy - cardH / 2 });
    }
  }

  // Draw edges & animated glowing data packets first (behind nodes)
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i]!;
    const a = posMap.get(e.from);
    const b = posMap.get(e.to);
    if (!a || !b) continue;

    const pEdge = easeOutCubic((localT - 0.2 - i * 0.08) / 0.45);
    if (pEdge <= 0.02) continue;

    const mx = (a.cx + b.cx) / 2;
    const my = (a.cy + b.cy) / 2 - (Math.abs(a.cy - b.cy) < 12 ? 22 * S : 0);

    ctx.save();
    ctx.globalAlpha = pEdge;
    ctx.strokeStyle = hexToRgba(accent, 0.65);
    ctx.lineWidth = Math.max(2, 2.8 * S);
    ctx.beginPath();
    ctx.moveTo(a.cx, a.cy);
    ctx.quadraticCurveTo(mx, my, b.cx, b.cy);
    ctx.stroke();

    // Animated glowing data packet traveling along edge
    if (e.animated !== false) {
      const u = (localT * 0.65 + i * 0.23) % 1;
      const px = (1 - u) * (1 - u) * a.cx + 2 * (1 - u) * u * mx + u * u * b.cx;
      const py = (1 - u) * (1 - u) * a.cy + 2 * (1 - u) * u * my + u * u * b.cy;

      const glow = ctx.createRadialGradient(px, py, 1, px, py, 14 * S);
      glow.addColorStop(0, accent2);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(px, py, 14 * S, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(px, py, 4.5 * S, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Draw architecture nodes
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const pos = posMap.get(n.id)!;
    const pNode = springOut((localT - 0.08 - i * 0.1) / 0.45);
    if (pNode <= 0.02) continue;

    const col = n.color || (n.tier ? tierColors[n.tier] : undefined) || accent;

    ctx.save();
    ctx.globalAlpha = clamp01(pNode);
    roundRectPath(ctx, pos.x, pos.y, cardW, cardH, 13 * S);
    ctx.fillStyle = lightTheme ? '#FFFFFF' : hexToRgba(preset.palette.surface, 0.96);
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(1.8, 2.4 * S);
    ctx.stroke();

    // Top color bar inside node card
    roundRectPath(ctx, pos.x + 12 * S, pos.y + 8 * S, cardW - 24 * S, 4 * S, 2 * S);
    ctx.fillStyle = col;
    ctx.fill();

    drawSingleLineFit(ctx, n.label, {
      id: `sc${sceneIdx}_arch_n${i}`,
      x: pos.cx,
      y: pos.y + (n.sublabel ? cardH * 0.45 : cardH * 0.56),
      maxWidth: cardW - 22 * S,
      fontSize: Math.round(18 * S),
      minFontSize: 13.5,
      fontWeight: 800,
      fontFamily: preset.typography.displayFont,
      color: preset.palette.ink,
      align: 'center',
      baseline: 'middle',
      collectBoxes,
    });
    if (n.sublabel) {
      drawSingleLineFit(ctx, n.sublabel, {
        id: `sc${sceneIdx}_arch_s${i}`,
        x: pos.cx,
        y: pos.y + cardH * 0.74,
        maxWidth: cardW - 22 * S,
        fontSize: Math.round(14.5 * S),
        minFontSize: 13,
        fontWeight: 600,
        fontFamily: preset.typography.monoFont,
        color: preset.palette.muted,
        align: 'center',
        baseline: 'middle',
        collectBoxes,
      });
    }
    ctx.restore();
  }
}

function renderCodeTerminalDiff(
  ctx: CanvasRenderingContext2D,
  scene: ExplainerScene,
  preset: ExplainerStylePreset,
  layout: LayoutStage,
  localT: number,
  sceneIdx: number,
  collectBoxes?: TextBox[],
): void {
  const { stageX, stageY, stageW, stageH, S, accent } = layout;
  const lines =
    scene.data.codeLines && scene.data.codeLines.length > 0
      ? scene.data.codeLines.slice(0, 9)
      : [
          { text: '// Luồng xử lý 60fps chuẩn xác', kind: 'comment' as const },
          { text: '- const out = slowRender(frames);', kind: 'remove' as const },
          { text: '+ const out = streamFfmpegPipe(frames, 60);', kind: 'add' as const },
          { text: '  return probeMp4(out);', kind: 'highlight' as const },
        ];

  const winH = Math.min(stageH, Math.max(240 * S, (lines.length + 2.2) * 44 * S));
  const winY = stageY + (stageH - winH) / 2;
  const headerH = Math.round(42 * S);

  // Dark terminal chrome
  roundRectPath(ctx, stageX, winY, stageW, winH, 16 * S);
  ctx.fillStyle = '#0D1117';
  ctx.fill();
  ctx.strokeStyle = hexToRgba(accent, 0.55);
  ctx.lineWidth = Math.max(1.5, 2 * S);
  ctx.stroke();

  // Top title bar
  ctx.save();
  roundRectPath(ctx, stageX, winY, stageW, headerH, 16 * S);
  ctx.fillStyle = '#161B22';
  ctx.fill();
  ctx.fillRect(stageX, winY + headerH / 2, stageW, headerH / 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.moveTo(stageX, winY + headerH);
  ctx.lineTo(stageX + stageW, winY + headerH);
  ctx.stroke();

  // Window traffic dots
  const dotCols = ['#EF4444', '#F59E0B', '#10B981'];
  for (let d = 0; d < 3; d++) {
    ctx.fillStyle = dotCols[d]!;
    ctx.beginPath();
    ctx.arc(stageX + (22 + d * 20) * S, winY + headerH / 2, 5.5 * S, 0, Math.PI * 2);
    ctx.fill();
  }
  drawSingleLineFit(ctx, 'explainer-diff.ts', {
    id: `sc${sceneIdx}_code_tab`,
    x: stageX + stageW / 2,
    y: winY + headerH / 2,
    maxWidth: stageW * 0.5,
    fontSize: Math.round(15 * S),
    minFontSize: 13.5,
    fontWeight: 600,
    fontFamily: preset.typography.monoFont,
    color: '#8B949E',
    align: 'center',
    baseline: 'middle',
    collectBoxes,
  });
  ctx.restore();

  // Code lines with progressive reveal + typing
  const bodyTop = winY + headerH + 14 * S;
  const availBodyH = winH - headerH - 28 * S;
  const rowH = Math.min(Math.round(46 * S), Math.floor(availBodyH / Math.max(1, lines.length)));
  const codeFs = Math.max(15, Math.min(Math.round(20 * S), Math.round(rowH * 0.54)));

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i]!;
    const revealP = clamp01((localT - 0.14 - i * 0.22) / 0.45);
    if (revealP <= 0.01) continue;

    const ry = bodyTop + i * rowH;
    const isAdd = ln.kind === 'add';
    const isRem = ln.kind === 'remove';
    const isHi = ln.kind === 'highlight';
    const isCom = ln.kind === 'comment';

    if (isAdd || isRem || isHi) {
      ctx.fillStyle = isAdd
        ? 'rgba(16, 185, 129, 0.16)'
        : isRem
          ? 'rgba(239, 68, 68, 0.16)'
          : hexToRgba(accent, 0.18);
      ctx.fillRect(stageX + 4 * S, ry, stageW - 8 * S, rowH - 2 * S);

      ctx.fillStyle = isAdd ? '#10B981' : isRem ? '#EF4444' : accent;
      ctx.fillRect(stageX + 4 * S, ry, 4 * S, rowH - 2 * S);
    }

    // Line number
    drawSingleLineFit(ctx, String(i + 1).padStart(2, '0'), {
      id: `sc${sceneIdx}_codeln_${i}`,
      x: stageX + 34 * S,
      y: ry + rowH / 2,
      maxWidth: 32 * S,
      fontSize: Math.max(13.5, Math.round(codeFs * 0.8)),
      minFontSize: 13,
      fontWeight: 600,
      fontFamily: preset.typography.monoFont,
      color: '#6E7681',
      align: 'right',
      baseline: 'middle',
    });

    const fullText = ln.text;
    const charCount = Math.max(1, Math.ceil(fullText.length * easeOutCubic(revealP)));
    const visibleText = fullText.slice(0, charCount);
    const textCol = isAdd ? '#6EE7B7' : isRem ? '#FCA5A5' : isCom ? '#8B949E' : isHi ? '#FDE68A' : '#E6EDF3';

    const res = drawSingleLineFit(ctx, visibleText, {
      id: `sc${sceneIdx}_code_${i}`,
      x: stageX + 50 * S,
      y: ry + rowH / 2,
      maxWidth: stageW - 72 * S,
      fontSize: codeFs,
      minFontSize: 14,
      fontWeight: isHi ? 700 : 500,
      fontFamily: preset.typography.monoFont,
      color: textCol,
      baseline: 'middle',
      collectBoxes,
    });

    // Blinking cursor on active typing line
    if (revealP < 0.99 || (i === lines.length - 1 && Math.floor(localT * 3) % 2 === 0)) {
      if (revealP < 0.99 || i === lines.length - 1) {
        ctx.fillStyle = accent;
        ctx.fillRect(stageX + 54 * S + res.width, ry + rowH * 0.22, 8 * S, rowH * 0.56);
      }
    }
  }
}

function evalMathCurve(curveType: ExplainerCurveType, u: number): number {
  switch (curveType) {
    case 'exponential':
      return (Math.exp(3.4 * u) - 1) / (Math.exp(3.4) - 1);
    case 'sigmoid':
      return 1 / (1 + Math.exp(-10 * (u - 0.5)));
    case 'sine_wave':
      return 0.5 + 0.42 * Math.sin(u * Math.PI * 3 - Math.PI * 0.25);
    case 'parabola':
      return u * u;
    case 'bell_curve':
      return Math.exp(-Math.pow((u - 0.5) / 0.19, 2));
    case 'compound':
      return Math.pow(u, 2.5) * 0.85 + u * 0.15;
    default:
      return u;
  }
}

function renderMathCurveGraph(
  ctx: CanvasRenderingContext2D,
  scene: ExplainerScene,
  preset: ExplainerStylePreset,
  layout: LayoutStage,
  localT: number,
  sceneIdx: number,
  collectBoxes?: TextBox[],
): void {
  const { stageX, stageY, stageW, stageH, S, accent, accent2, lightTheme } = layout;
  const curveType: ExplainerCurveType = scene.data.curveType ?? 'sigmoid';

  // Panel backdrop
  roundRectPath(ctx, stageX, stageY, stageW, stageH, 16 * S);
  ctx.fillStyle = lightTheme ? 'rgba(255, 255, 255, 0.86)' : hexToRgba(preset.palette.surface, 0.82);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(preset.palette.ink, 0.14);
  ctx.lineWidth = Math.max(1.2, 1.5 * S);
  ctx.stroke();

  const plotL = stageX + 76 * S;
  const plotR = stageX + stageW - 36 * S;
  const plotT = stageY + 62 * S;
  const plotB = stageY + stageH - 58 * S;
  const plotW = Math.max(80, plotR - plotL);
  const plotH = Math.max(80, plotB - plotT);

  // Subtle Cartesian gridlines
  ctx.strokeStyle = hexToRgba(preset.palette.ink, lightTheme ? 0.08 : 0.1);
  ctx.lineWidth = Math.max(1, S);
  for (let i = 1; i <= 4; i++) {
    const gy = plotB - (plotH * i) / 4;
    ctx.beginPath();
    ctx.moveTo(plotL, gy);
    ctx.lineTo(plotR, gy);
    ctx.stroke();
  }
  for (let i = 1; i <= 5; i++) {
    const gx = plotL + (plotW * i) / 5;
    ctx.beginPath();
    ctx.moveTo(gx, plotT);
    ctx.lineTo(gx, plotB);
    ctx.stroke();
  }

  // Axes
  ctx.strokeStyle = preset.palette.muted;
  ctx.lineWidth = Math.max(1.8, 2.2 * S);
  ctx.beginPath();
  ctx.moveTo(plotL, plotT - 8 * S);
  ctx.lineTo(plotL, plotB);
  ctx.lineTo(plotR + 8 * S, plotB);
  ctx.stroke();

  // Progressive curve trace
  const drawP = easeInOutCubic((localT - 0.12) / 1.45);
  const steps = 80;
  const maxStep = Math.max(2, Math.floor(steps * drawP));

  // Gradient area fill under curve
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(plotL, plotB);
  for (let i = 0; i <= maxStep; i++) {
    const u = i / steps;
    const v = evalMathCurve(curveType, u);
    const px = plotL + u * plotW;
    const py = plotB - v * plotH * 0.92;
    ctx.lineTo(px, py);
  }
  const endU = maxStep / steps;
  const endV = evalMathCurve(curveType, endU);
  const endX = plotL + endU * plotW;
  const endY = plotB - endV * plotH * 0.92;
  ctx.lineTo(endX, plotB);
  ctx.closePath();

  const areaGrad = ctx.createLinearGradient(0, plotT, 0, plotB);
  areaGrad.addColorStop(0, hexToRgba(accent, 0.34));
  areaGrad.addColorStop(1, hexToRgba(accent, 0.02));
  ctx.fillStyle = areaGrad;
  ctx.fill();

  // Glowing curve outer + inner strokes
  ctx.beginPath();
  for (let i = 0; i <= maxStep; i++) {
    const u = i / steps;
    const v = evalMathCurve(curveType, u);
    const px = plotL + u * plotW;
    const py = plotB - v * plotH * 0.92;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.strokeStyle = hexToRgba(accent, 0.35);
  ctx.lineWidth = 10 * S;
  ctx.lineCap = 'round';
  ctx.stroke();

  ctx.strokeStyle = accent;
  ctx.lineWidth = 4 * S;
  ctx.stroke();

  // Dashed projection lines from tip dot to axes
  ctx.setLineDash([6 * S, 5 * S]);
  ctx.strokeStyle = hexToRgba(accent2, 0.72);
  ctx.lineWidth = 1.6 * S;
  ctx.beginPath();
  ctx.moveTo(endX, endY);
  ctx.lineTo(endX, plotB);
  ctx.moveTo(endX, endY);
  ctx.lineTo(plotL, endY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Glowing head orb
  ctx.fillStyle = accent2;
  ctx.beginPath();
  ctx.arc(endX, endY, 7.5 * S, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2.2 * S;
  ctx.stroke();
  ctx.restore();

  // Formula & Curve Label Pill in top-left of panel
  const formula = scene.data.formulaText || scene.data.curveLabel || curveType.toUpperCase();
  const pillW = Math.min(plotW * 0.72, 340 * S);
  const pillH = Math.round(38 * S);
  roundRectPath(ctx, plotL + 12 * S, stageY + 14 * S, pillW, pillH, 10 * S);
  ctx.fillStyle = hexToRgba(accent2, lightTheme ? 0.16 : 0.18);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(accent2, 0.55);
  ctx.lineWidth = 1.4 * S;
  ctx.stroke();

  drawSingleLineFit(ctx, formula, {
    id: `sc${sceneIdx}_math_formula`,
    x: plotL + 24 * S,
    y: stageY + 14 * S + pillH / 2,
    maxWidth: pillW - 24 * S,
    fontSize: Math.round(17 * S),
    minFontSize: 13.5,
    fontWeight: 700,
    fontFamily: preset.typography.monoFont,
    color: lightTheme ? preset.palette.ink : accent2,
    baseline: 'middle',
    collectBoxes,
  });

  // Axis labels
  drawSingleLineFit(ctx, scene.data.xAxisLabel || 'Thời gian (t)', {
    id: `sc${sceneIdx}_math_x`,
    x: plotR,
    y: plotB + 16 * S,
    maxWidth: plotW * 0.65,
    fontSize: Math.round(16 * S),
    minFontSize: 13.5,
    fontWeight: 700,
    fontFamily: preset.typography.bodyFont,
    color: preset.palette.muted,
    align: 'right',
    collectBoxes,
  });
  drawSingleLineFit(ctx, scene.data.yAxisLabel || 'Giá trị', {
    id: `sc${sceneIdx}_math_y`,
    x: stageX + 18 * S,
    y: stageY + 20 * S,
    maxWidth: 120 * S,
    fontSize: Math.round(15 * S),
    minFontSize: 13.5,
    fontWeight: 700,
    fontFamily: preset.typography.bodyFont,
    color: preset.palette.muted,
    collectBoxes,
  });
}

interface AlgoSortStep {
  arr: number[];
  compareA: number;
  compareB: number;
  sortedFrom: number;
}

function buildSortSteps(initial: number[]): AlgoSortStep[] {
  const arr = initial.slice(0, 12);
  const steps: AlgoSortStep[] = [{ arr: [...arr], compareA: -1, compareB: -1, sortedFrom: arr.length }];
  for (let i = 0; i < arr.length; i++) {
    for (let j = 0; j < arr.length - i - 1; j++) {
      steps.push({ arr: [...arr], compareA: j, compareB: j + 1, sortedFrom: arr.length - i });
      if (arr[j]! > arr[j + 1]!) {
        const tmp = arr[j]!;
        arr[j] = arr[j + 1]!;
        arr[j + 1] = tmp;
        steps.push({ arr: [...arr], compareA: j, compareB: j + 1, sortedFrom: arr.length - i });
      }
    }
  }
  steps.push({ arr: [...arr], compareA: -1, compareB: -1, sortedFrom: 0 });
  return steps;
}

function renderAlgoSortBars(
  ctx: CanvasRenderingContext2D,
  scene: ExplainerScene,
  preset: ExplainerStylePreset,
  layout: LayoutStage,
  localT: number,
  durationSec: number,
  sceneIdx: number,
  collectBoxes?: TextBox[],
): void {
  const { stageX, stageY, stageW, stageH, S, accent, accent2, lightTheme } = layout;
  const rawVals =
    scene.data.algoValues && scene.data.algoValues.length >= 3
      ? scene.data.algoValues.slice(0, 12)
      : [72, 28, 88, 41, 64, 19, 93, 52];

  const steps = buildSortSteps(rawVals);
  const progress = clamp01((localT - 0.15) / Math.max(1.2, durationSec - 0.65));
  const stepIdx = Math.min(steps.length - 1, Math.floor(progress * (steps.length - 1)));
  const cur = steps[stepIdx]!;

  roundRectPath(ctx, stageX, stageY, stageW, stageH, 16 * S);
  ctx.fillStyle = lightTheme ? 'rgba(255,255,255,0.88)' : hexToRgba(preset.palette.surface, 0.84);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(preset.palette.ink, 0.14);
  ctx.lineWidth = Math.max(1.2, 1.5 * S);
  ctx.stroke();

  // Top meta bar: Algorithm name & step counter
  const metaY = stageY + 18 * S;
  drawSingleLineFit(ctx, scene.data.algoName || 'Trực quan Thuật toán Sắp xếp', {
    id: `sc${sceneIdx}_algo_name`,
    x: stageX + 24 * S,
    y: metaY,
    maxWidth: stageW * 0.62,
    fontSize: Math.round(18 * S),
    minFontSize: 14,
    fontWeight: 700,
    fontFamily: preset.typography.displayFont,
    color: preset.palette.ink,
    collectBoxes,
  });
  drawSingleLineFit(ctx, `Bước ${stepIdx + 1}/${steps.length}`, {
    id: `sc${sceneIdx}_algo_step`,
    x: stageX + stageW - 24 * S,
    y: metaY,
    maxWidth: stageW * 0.3,
    fontSize: Math.round(16 * S),
    minFontSize: 13.5,
    fontWeight: 700,
    fontFamily: preset.typography.monoFont,
    color: accent,
    align: 'right',
    collectBoxes,
  });

  // Bars geometry
  const barAreaX = stageX + 28 * S;
  const barAreaW = stageW - 56 * S;
  const barAreaTop = stageY + 76 * S;
  const barAreaBottom = stageY + stageH - 32 * S;
  const barAreaH = Math.max(80, barAreaBottom - barAreaTop);
  const maxVal = Math.max(1, ...cur.arr);

  const n = cur.arr.length;
  const gap = Math.max(8 * S, barAreaW * 0.018);
  const barW = Math.max(18 * S, (barAreaW - gap * (n - 1)) / n);

  for (let i = 0; i < n; i++) {
    const val = cur.arr[i]!;
    const hFrac = Math.max(0.1, val / maxVal);
    const bh = barAreaH * hFrac * easeOutCubic(localT / 0.4);
    const bx = barAreaX + i * (barW + gap);
    const by = barAreaBottom - bh;

    const isComparing = i === cur.compareA || i === cur.compareB;
    const isSorted = i >= cur.sortedFrom;
    const fill = isComparing
      ? accent2
      : isSorted
        ? accent
        : lightTheme
          ? '#94A3B8'
          : hexToRgba(preset.palette.ink, 0.28);

    roundRectPath(ctx, bx, by, barW, bh, 8 * S);
    ctx.fillStyle = fill;
    ctx.fill();

    if (isComparing) {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(1.5, 2.2 * S);
      ctx.stroke();
    }

    drawSingleLineFit(ctx, String(Math.round(val)), {
      id: `sc${sceneIdx}_algob_${i}`,
      x: bx + barW / 2,
      y: by - 14 * S,
      maxWidth: barW + gap * 0.7,
      fontSize: Math.round(15 * S),
      minFontSize: 13,
      fontWeight: 800,
      fontFamily: preset.typography.monoFont,
      color: isComparing ? accent2 : preset.palette.ink,
      align: 'center',
      baseline: 'middle',
      collectBoxes,
    });
  }
}

function renderBarChartRace(
  ctx: CanvasRenderingContext2D,
  scene: ExplainerScene,
  preset: ExplainerStylePreset,
  layout: LayoutStage,
  localT: number,
  sceneIdx: number,
  collectBoxes?: TextBox[],
): void {
  const { stageX, stageY, stageW, stageH, S, isPortrait, accent, accent2, lightTheme } = layout;
  const bars =
    scene.data.bars && scene.data.bars.length > 0
      ? scene.data.bars.slice(0, 6)
      : [
          { label: 'Phương án A', value: 38, unit: '%' },
          { label: 'Trung bình', value: 62, unit: '%' },
          { label: 'Tối ưu 60fps', value: 96, unit: '%', highlight: true },
        ];

  const maxVal = Math.max(1, ...bars.map((b) => Math.abs(b.value)));
  const gap = Math.round((isPortrait ? 18 : 16) * S);
  const rowH = Math.min(Math.round((isPortrait ? 86 : 74) * S), Math.floor((stageH - gap * (bars.length - 1)) / bars.length));

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!;
    const pRow = easeOutQuart((localT - 0.1 - i * 0.11) / 0.85);
    const ry = stageY + i * (rowH + gap);

    const isHi = Boolean(b.highlight);
    const barColor = b.color || (isHi ? accent : i % 2 === 1 ? accent2 : hexToRgba(preset.palette.ink, lightTheme ? 0.3 : 0.36));

    // Row container card
    roundRectPath(ctx, stageX, ry, stageW, rowH, 12 * S);
    ctx.fillStyle = lightTheme ? 'rgba(255,255,255,0.88)' : hexToRgba(preset.palette.surface, 0.86);
    ctx.fill();
    ctx.strokeStyle = isHi ? hexToRgba(accent, 0.72) : hexToRgba(preset.palette.ink, 0.12);
    ctx.lineWidth = Math.max(1.2, (isHi ? 2.2 : 1.3) * S);
    ctx.stroke();

    if (isPortrait) {
      // Portrait stacked bar row: top label + animated value, bottom full-width bar
      const valText = `${Math.round(b.value * pRow).toLocaleString('en-US')}${b.unit ? ` ${b.unit}` : ''}`;
      drawSingleLineFit(ctx, b.label, {
        id: `sc${sceneIdx}_bar_lbl_${i}`,
        x: stageX + 16 * S,
        y: ry + 22 * S,
        maxWidth: stageW * 0.62,
        fontSize: Math.round(18 * S),
        minFontSize: 14,
        fontWeight: 700,
        fontFamily: preset.typography.displayFont,
        color: preset.palette.ink,
        baseline: 'middle',
        collectBoxes,
      });
      drawSingleLineFit(ctx, valText, {
        id: `sc${sceneIdx}_bar_val_${i}`,
        x: stageX + stageW - 16 * S,
        y: ry + 22 * S,
        maxWidth: stageW * 0.3,
        fontSize: Math.round(19 * S),
        minFontSize: 14,
        fontWeight: 800,
        fontFamily: preset.typography.monoFont,
        color: isHi ? accent : preset.palette.ink,
        align: 'right',
        baseline: 'middle',
        collectBoxes,
      });

      const trackX = stageX + 16 * S;
      const trackW = stageW - 32 * S;
      const trackY = ry + rowH - 28 * S;
      const trackH = Math.round(16 * S);
      roundRectPath(ctx, trackX, trackY, trackW, trackH, 8 * S);
      ctx.fillStyle = lightTheme ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.08)';
      ctx.fill();

      const fillW = Math.max(12 * S, trackW * clamp01(Math.abs(b.value) / maxVal) * pRow);
      roundRectPath(ctx, trackX, trackY, fillW, trackH, 8 * S);
      ctx.fillStyle = barColor;
      ctx.fill();
    } else {
      // Landscape 16:9: Left label column | Middle animated bar track | Right bold counter
      const labelW = Math.round(stageW * 0.27);
      const valW = Math.round(stageW * 0.14);
      const trackX = stageX + labelW + 18 * S;
      const trackW = Math.max(120, stageW - labelW - valW - 44 * S);
      const trackH = Math.round(rowH * 0.48);
      const trackY = ry + (rowH - trackH) / 2;

      drawSingleLineFit(ctx, b.label, {
        id: `sc${sceneIdx}_bar_lbl_${i}`,
        x: stageX + 18 * S,
        y: ry + rowH / 2,
        maxWidth: labelW - 12 * S,
        fontSize: Math.round(18 * S),
        minFontSize: 14,
        fontWeight: isHi ? 800 : 600,
        fontFamily: preset.typography.displayFont,
        color: preset.palette.ink,
        baseline: 'middle',
        collectBoxes,
      });

      roundRectPath(ctx, trackX, trackY, trackW, trackH, 9 * S);
      ctx.fillStyle = lightTheme ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.08)';
      ctx.fill();

      const fillW = Math.max(16 * S, trackW * clamp01(Math.abs(b.value) / maxVal) * pRow);
      roundRectPath(ctx, trackX, trackY, fillW, trackH, 9 * S);
      ctx.fillStyle = barColor;
      ctx.fill();

      const valText = `${Math.round(b.value * pRow).toLocaleString('en-US')}${b.unit ? ` ${b.unit}` : ''}`;
      drawSingleLineFit(ctx, valText, {
        id: `sc${sceneIdx}_bar_val_${i}`,
        x: stageX + stageW - 18 * S,
        y: ry + rowH / 2,
        maxWidth: valW,
        fontSize: Math.round(20 * S),
        minFontSize: 14,
        fontWeight: 800,
        fontFamily: preset.typography.monoFont,
        color: isHi ? accent : preset.palette.ink,
        align: 'right',
        baseline: 'middle',
        collectBoxes,
      });
    }
  }
}

function renderDossierTimeline(
  ctx: CanvasRenderingContext2D,
  scene: ExplainerScene,
  preset: ExplainerStylePreset,
  layout: LayoutStage,
  localT: number,
  sceneIdx: number,
  collectBoxes?: TextBox[],
): void {
  const { stageX, stageY, stageW, stageH, S, isPortrait, accent, accent2, lightTheme } = layout;
  const steps =
    scene.data.timelineSteps && scene.data.timelineSteps.length > 0
      ? scene.data.timelineSteps.slice(0, 4)
      : [
          { yearOrTag: 'GIAI ĐOẠN 1', heading: 'Khởi điểm', detail: 'Dữ liệu đầu tiên xuất hiện.' },
          { yearOrTag: 'GIAI ĐOẠN 2', heading: 'Bước ngoặt', detail: 'Chuyển đổi quy mô lớn.', highlight: true },
          { yearOrTag: 'GIAI ĐOẠN 3', heading: 'Kết quả', detail: 'Định hình tiêu chuẩn mới.' },
        ];

  const spineP = easeOutCubic((localT - 0.08) / 0.85);

  if (isPortrait) {
    // Vertical spine on left + stacked dossier evidence cards
    const spineX = stageX + 26 * S;
    const gap = Math.round(16 * S);
    const cardH = Math.min(Math.round(156 * S), Math.floor((stageH - gap * (steps.length - 1)) / steps.length));
    const cardX = spineX + 34 * S;
    const cardW = stageW - (cardX - stageX);

    const startY = stageY + cardH * 0.5;
    const endY = stageY + (steps.length - 1) * (cardH + gap) + cardH * 0.5;
    ctx.strokeStyle = hexToRgba(accent, 0.55);
    ctx.lineWidth = Math.max(2.5, 3.5 * S);
    ctx.beginPath();
    ctx.moveTo(spineX, startY);
    ctx.lineTo(spineX, lerp(startY, endY, spineP));
    ctx.stroke();

    for (let i = 0; i < steps.length; i++) {
      const st = steps[i]!;
      const pCard = easeOutCubic((localT - 0.14 - i * 0.16) / 0.45);
      const cy = stageY + i * (cardH + gap);
      const nodeY = cy + cardH / 2;

      ctx.save();
      ctx.globalAlpha = pCard;
      ctx.fillStyle = st.highlight ? accent : accent2;
      ctx.beginPath();
      ctx.arc(spineX, nodeY, (st.highlight ? 11 : 8) * S, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = lightTheme ? '#FFFFFF' : '#0A0B0F';
      ctx.lineWidth = 2.5 * S;
      ctx.stroke();

      roundRectPath(ctx, cardX, cy, cardW, cardH, 14 * S);
      ctx.fillStyle = lightTheme ? 'rgba(255,255,255,0.92)' : hexToRgba(preset.palette.surface, 0.9);
      ctx.fill();
      ctx.strokeStyle = st.highlight ? accent : hexToRgba(preset.palette.ink, 0.16);
      ctx.lineWidth = Math.max(1.4, (st.highlight ? 2.4 : 1.4) * S);
      ctx.stroke();

      drawSingleLineFit(ctx, st.yearOrTag.toUpperCase(), {
        id: `sc${sceneIdx}_tl_tag_${i}`,
        x: cardX + 18 * S,
        y: cy + 16 * S,
        maxWidth: cardW - 36 * S,
        fontSize: Math.round(15 * S),
        minFontSize: 13.5,
        fontWeight: 800,
        fontFamily: preset.typography.monoFont,
        color: st.highlight ? accent : accent2,
        collectBoxes,
      });
      const hRes = drawWrappedText(ctx, st.heading, {
        id: `sc${sceneIdx}_tl_h_${i}`,
        x: cardX + 18 * S,
        y: cy + 40 * S,
        maxWidth: cardW - 36 * S,
        fontSize: Math.round(21 * S),
        fontWeight: 800,
        fontFamily: preset.typography.displayFont,
        color: preset.palette.ink,
        maxLines: 1,
        collectBoxes,
      });
      if (st.detail.trim()) {
        drawWrappedText(ctx, st.detail, {
          id: `sc${sceneIdx}_tl_d_${i}`,
          x: cardX + 18 * S,
          y: hRes.bottomY + 8 * S,
          maxWidth: cardW - 36 * S,
          fontSize: Math.round(16 * S),
          fontWeight: 500,
          fontFamily: preset.typography.bodyFont,
          color: preset.palette.muted,
          maxLines: 2,
          collectBoxes,
        });
      }
      ctx.restore();
    }
    return;
  }

  // Landscape 16:9: Horizontal spine + side-by-side illuminated dossier cards
  const gap = Math.round(18 * S);
  const cardW = (stageW - gap * (steps.length - 1)) / steps.length;
  const spineY = stageY + 34 * S;
  const cardY = spineY + 34 * S;
  const cardH = Math.min(Math.round(260 * S), stageH - 76 * S);

  const firstCx = stageX + cardW / 2;
  const lastCx = stageX + (steps.length - 1) * (cardW + gap) + cardW / 2;
  ctx.strokeStyle = hexToRgba(accent, 0.55);
  ctx.lineWidth = Math.max(2.5, 3.5 * S);
  ctx.beginPath();
  ctx.moveTo(firstCx, spineY);
  ctx.lineTo(lerp(firstCx, lastCx, spineP), spineY);
  ctx.stroke();

  for (let i = 0; i < steps.length; i++) {
    const st = steps[i]!;
    const pCard = easeOutCubic((localT - 0.14 - i * 0.16) / 0.45);
    const cx = stageX + i * (cardW + gap);
    const centerCardX = cx + cardW / 2;

    ctx.save();
    ctx.globalAlpha = pCard;

    // Spine dot + vertical drop connector
    ctx.strokeStyle = hexToRgba(st.highlight ? accent : accent2, 0.55);
    ctx.lineWidth = 2 * S;
    ctx.beginPath();
    ctx.moveTo(centerCardX, spineY);
    ctx.lineTo(centerCardX, cardY);
    ctx.stroke();

    ctx.fillStyle = st.highlight ? accent : accent2;
    ctx.beginPath();
    ctx.arc(centerCardX, spineY, (st.highlight ? 11 : 8.5) * S, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = lightTheme ? '#FFFFFF' : '#0A0B0F';
    ctx.lineWidth = 2.5 * S;
    ctx.stroke();

    // Evidence card
    roundRectPath(ctx, cx, cardY + (1 - pCard) * 16 * S, cardW, cardH, 14 * S);
    ctx.fillStyle = lightTheme ? 'rgba(255,255,255,0.92)' : hexToRgba(preset.palette.surface, 0.9);
    ctx.fill();
    ctx.strokeStyle = st.highlight ? accent : hexToRgba(preset.palette.ink, 0.16);
    ctx.lineWidth = Math.max(1.4, (st.highlight ? 2.4 : 1.4) * S);
    ctx.stroke();

    const innerY = cardY + (1 - pCard) * 16 * S;
    drawSingleLineFit(ctx, st.yearOrTag.toUpperCase(), {
      id: `sc${sceneIdx}_tl_tag_${i}`,
      x: cx + 18 * S,
      y: innerY + 18 * S,
      maxWidth: cardW - 36 * S,
      fontSize: Math.round(15 * S),
      minFontSize: 13.5,
      fontWeight: 800,
      fontFamily: preset.typography.monoFont,
      color: st.highlight ? accent : accent2,
      collectBoxes,
    });
    const hRes = drawWrappedText(ctx, st.heading, {
      id: `sc${sceneIdx}_tl_h_${i}`,
      x: cx + 18 * S,
      y: innerY + 46 * S,
      maxWidth: cardW - 36 * S,
      fontSize: Math.round(21 * S),
      fontWeight: 800,
      fontFamily: preset.typography.displayFont,
      color: preset.palette.ink,
      maxLines: 2,
      collectBoxes,
    });
    if (st.detail.trim()) {
      drawWrappedText(ctx, st.detail, {
        id: `sc${sceneIdx}_tl_d_${i}`,
        x: cx + 18 * S,
        y: hRes.bottomY + 10 * S,
        maxWidth: cardW - 36 * S,
        fontSize: Math.round(16 * S),
        fontWeight: 500,
        fontFamily: preset.typography.bodyFont,
        color: preset.palette.muted,
        maxLines: 3,
        collectBoxes,
      });
    }
    ctx.restore();
  }
}

function renderBentoKeynoteGrid(
  ctx: CanvasRenderingContext2D,
  scene: ExplainerScene,
  preset: ExplainerStylePreset,
  layout: LayoutStage,
  localT: number,
  sceneIdx: number,
  collectBoxes?: TextBox[],
): void {
  const { stageX, stageY, stageW, stageH, S, isPortrait, accent, accent2, lightTheme } = layout;
  const cards =
    scene.data.kpiCards && scene.data.kpiCards.length > 0
      ? scene.data.kpiCards.slice(0, 4)
      : [
          { label: 'Chi phí API', value: '$0', delta: '100% cục bộ', accent: true },
          { label: 'Tốc độ khung', value: '60 FPS', detail: 'Chuẩn H.264 CFR' },
          { label: 'Kiểm lỗi chữ', value: 'Readcheck', detail: 'Tự động từng cảnh' },
        ];

  const cols = isPortrait ? 1 : cards.length === 4 ? 2 : cards.length;
  const rows = Math.ceil(cards.length / cols);
  const gap = Math.round(18 * S);
  const cellW = (stageW - gap * (cols - 1)) / cols;
  const cellH = Math.min(Math.round((isPortrait ? 172 : 240) * S), (stageH - gap * (rows - 1)) / rows);

  for (let i = 0; i < cards.length; i++) {
    const c = cards[i]!;
    const col = i % cols;
    const row = Math.floor(i / cols);
    const pCard = springOut((localT - 0.1 - i * 0.12) / 0.5);

    const x = stageX + col * (cellW + gap);
    const y = stageY + row * (cellH + gap) + (1 - clamp01(pCard)) * 18 * S;
    const isAcc = Boolean(c.accent);

    ctx.save();
    ctx.globalAlpha = clamp01(pCard);
    roundRectPath(ctx, x, y, cellW, cellH, 18 * S);
    if (isAcc) {
      const grad = ctx.createLinearGradient(x, y, x + cellW, y + cellH);
      grad.addColorStop(0, accent);
      grad.addColorStop(1, hexToRgba(accent, 0.82));
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = lightTheme ? 'rgba(255,255,255,0.92)' : hexToRgba(preset.palette.surface, 0.9);
    }
    ctx.fill();
    ctx.strokeStyle = isAcc ? '#FFFFFF' : hexToRgba(preset.palette.ink, 0.14);
    ctx.lineWidth = Math.max(1.4, (isAcc ? 2.2 : 1.4) * S);
    ctx.stroke();

    const fgMain = isAcc ? (isLightHex(accent) ? '#0F172A' : '#FFFFFF') : preset.palette.ink;
    const fgMuted = isAcc ? (isLightHex(accent) ? 'rgba(15,23,42,0.75)' : 'rgba(255,255,255,0.84)') : preset.palette.muted;

    drawSingleLineFit(ctx, c.label.toUpperCase(), {
      id: `sc${sceneIdx}_kpi_lbl_${i}`,
      x: x + 22 * S,
      y: y + 22 * S,
      maxWidth: cellW - 44 * S,
      fontSize: Math.round(15.5 * S),
      minFontSize: 13.5,
      fontWeight: 700,
      fontFamily: preset.typography.monoFont,
      color: fgMuted,
      collectBoxes,
    });

    const animVal = formatAnimatedNumericString(c.value, clamp01((localT - 0.15 - i * 0.1) / 0.9));
    drawSingleLineFit(ctx, animVal, {
      id: `sc${sceneIdx}_kpi_val_${i}`,
      x: x + 22 * S,
      y: y + cellH * 0.48,
      maxWidth: cellW - 44 * S,
      fontSize: Math.round((isPortrait ? 44 : 46) * S),
      minFontSize: 24,
      fontWeight: 900,
      fontFamily: preset.typography.displayFont,
      color: isAcc ? fgMain : accent,
      baseline: 'middle',
      collectBoxes,
    });

    const footerTxt = c.delta || c.detail || '';
    if (footerTxt) {
      drawSingleLineFit(ctx, footerTxt, {
        id: `sc${sceneIdx}_kpi_det_${i}`,
        x: x + 22 * S,
        y: y + cellH - 28 * S,
        maxWidth: cellW - 44 * S,
        fontSize: Math.round(16 * S),
        minFontSize: 13.5,
        fontWeight: 600,
        fontFamily: preset.typography.bodyFont,
        color: isAcc ? fgMuted : accent2,
        baseline: 'middle',
        collectBoxes,
      });
    }
    ctx.restore();
  }
}

function renderSplitCompareVs(
  ctx: CanvasRenderingContext2D,
  scene: ExplainerScene,
  preset: ExplainerStylePreset,
  layout: LayoutStage,
  localT: number,
  sceneIdx: number,
  collectBoxes?: TextBox[],
): void {
  const { stageX, stageY, stageW, stageH, S, isPortrait, accent, accent2, lightTheme } = layout;
  const left = scene.data.compareLeft ?? {
    heading: 'Cách làm cũ',
    badge: 'Cũ',
    points: ['Tốn thời gian lặp lại', 'Khó kiểm soát sai số', 'Chi phí tăng nhanh'],
  };
  const right = scene.data.compareRight ?? {
    heading: 'Giải pháp mới',
    badge: 'Tối ưu',
    points: ['Nhanh và sắc nét 60fps', 'Chuẩn hóa dữ liệu tự động', 'Chi phí $0 API'],
  };

  const gap = Math.round((isPortrait ? 24 : 34) * S);
  const colW = isPortrait ? stageW : (stageW - gap) / 2;
  const colH = isPortrait ? (stageH - gap) / 2 : stageH;

  const drawSide = (
    side: typeof left,
    x: number,
    y: number,
    isWinner: boolean,
    idxKey: string,
    delay: number,
  ): void => {
    const p = easeOutCubic((localT - delay) / 0.45);
    const col = isWinner ? accent : preset.palette.muted;

    ctx.save();
    ctx.globalAlpha = p;
    roundRectPath(ctx, x, y + (1 - p) * 14 * S, colW, colH, 16 * S);
    ctx.fillStyle = lightTheme ? 'rgba(255,255,255,0.92)' : hexToRgba(preset.palette.surface, 0.9);
    ctx.fill();
    ctx.strokeStyle = isWinner ? accent : hexToRgba(preset.palette.ink, 0.16);
    ctx.lineWidth = Math.max(1.5, (isWinner ? 2.6 : 1.5) * S);
    ctx.stroke();

    const topY = y + (1 - p) * 14 * S;
    // Header bar
    const badgeText = (side.badge || (isWinner ? 'ƯU THẾ' : 'HẠN CHẾ')).toUpperCase();
    drawSingleLineFit(ctx, badgeText, {
      id: `sc${sceneIdx}_vs_b_${idxKey}`,
      x: x + 22 * S,
      y: topY + 20 * S,
      maxWidth: colW - 110 * S,
      fontSize: Math.round(14.5 * S),
      minFontSize: 13.5,
      fontWeight: 800,
      fontFamily: preset.typography.monoFont,
      color: col,
      collectBoxes,
    });
    if (side.score) {
      drawSingleLineFit(ctx, side.score, {
        id: `sc${sceneIdx}_vs_sc_${idxKey}`,
        x: x + colW - 22 * S,
        y: topY + 20 * S,
        maxWidth: 96 * S,
        fontSize: Math.round(18 * S),
        minFontSize: 14,
        fontWeight: 900,
        fontFamily: preset.typography.monoFont,
        color: isWinner ? accent2 : preset.palette.muted,
        align: 'right',
        collectBoxes,
      });
    }

    const hRes = drawWrappedText(ctx, side.heading, {
      id: `sc${sceneIdx}_vs_h_${idxKey}`,
      x: x + 22 * S,
      y: topY + 46 * S,
      maxWidth: colW - 44 * S,
      fontSize: Math.round(24 * S),
      fontWeight: 800,
      fontFamily: preset.typography.displayFont,
      color: preset.palette.ink,
      maxLines: 1,
      collectBoxes,
    });

    // Points list
    const pts = (side.points ?? []).slice(0, 4);
    const listStart = hRes.bottomY + 16 * S;
    const availH = Math.max(60, topY + colH - listStart - 16 * S);
    const rowStep = Math.min(Math.round(56 * S), availH / Math.max(1, pts.length));

    for (let i = 0; i < pts.length; i++) {
      const pi = easeOutCubic((localT - delay - 0.16 - i * 0.1) / 0.35);
      const py = listStart + i * rowStep;
      ctx.save();
      ctx.globalAlpha = pi;
      ctx.fillStyle = isWinner ? '#10B981' : '#EF4444';
      ctx.beginPath();
      ctx.arc(x + 30 * S, py + 12 * S, 6 * S, 0, Math.PI * 2);
      ctx.fill();

      drawWrappedText(ctx, pts[i]!, {
        id: `sc${sceneIdx}_vs_p_${idxKey}_${i}`,
        x: x + 48 * S,
        y: py,
        maxWidth: colW - 70 * S,
        fontSize: Math.round(17.5 * S),
        fontWeight: 600,
        fontFamily: preset.typography.bodyFont,
        color: preset.palette.ink,
        maxLines: 2,
        collectBoxes,
      });
      ctx.restore();
    }
    ctx.restore();
  };

  drawSide(left, stageX, stageY, false, 'L', 0.08);
  drawSide(
    right,
    isPortrait ? stageX : stageX + colW + gap,
    isPortrait ? stageY + colH + gap : stageY,
    true,
    'R',
    0.2,
  );

  // Center VS Emblem
  const vsP = springOut((localT - 0.18) / 0.48);
  const vsCx = stageX + stageW / 2;
  const vsCy = stageY + stageH / 2;
  const vsR = Math.round(28 * S * clamp01(vsP));
  if (vsR > 4) {
    ctx.save();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(vsCx, vsCy, vsR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = lightTheme ? '#FFFFFF' : preset.palette.bg;
    ctx.lineWidth = Math.max(3, 4 * S);
    ctx.stroke();

    drawSingleLineFit(ctx, 'VS', {
      id: `sc${sceneIdx}_vs_badge`,
      x: vsCx,
      y: vsCy,
      maxWidth: vsR * 1.6,
      fontSize: Math.round(19 * S),
      minFontSize: 14,
      fontWeight: 900,
      fontFamily: preset.typography.displayFont,
      color: '#FFFFFF',
      align: 'center',
      baseline: 'middle',
      collectBoxes,
    });
    ctx.restore();
  }
}

function renderCtaTakeawayCard(
  ctx: CanvasRenderingContext2D,
  scene: ExplainerScene,
  preset: ExplainerStylePreset,
  layout: LayoutStage,
  localT: number,
  sceneIdx: number,
  collectBoxes?: TextBox[],
): void {
  const { stageX, stageY, stageW, stageH, S, accent, accent2, lightTheme } = layout;
  const bullets =
    scene.bullets && scene.bullets.length > 0
      ? scene.bullets.slice(0, 4)
      : [
          'Tập trung vào dữ liệu và trực quan hóa sắc nét',
          'Kiểm chứng khung hình 60fps ngay trước khi xuất',
          'Kết hợp mượt mà với Flow Bridge trong một xưởng phim',
        ];

  roundRectPath(ctx, stageX, stageY, stageW, stageH, 18 * S);
  ctx.fillStyle = lightTheme ? 'rgba(255,255,255,0.92)' : hexToRgba(preset.palette.surface, 0.9);
  ctx.fill();
  ctx.strokeStyle = hexToRgba(accent, 0.55);
  ctx.lineWidth = Math.max(1.8, 2.4 * S);
  ctx.stroke();

  // Accent left stripe
  roundRectPath(ctx, stageX + 10 * S, stageY + 18 * S, 6 * S, stageH - 36 * S, 3 * S);
  ctx.fillStyle = accent;
  ctx.fill();

  const listTop = stageY + 28 * S;
  const ctaFooterH = Math.round(52 * S);
  const availH = Math.max(90, stageH - ctaFooterH - 58 * S);
  const rowGap = Math.round(14 * S);
  const rowH = Math.min(Math.round(78 * S), (availH - rowGap * (bullets.length - 1)) / bullets.length);

  for (let i = 0; i < bullets.length; i++) {
    const p = easeOutCubic((localT - 0.12 - i * 0.15) / 0.42);
    const ry = listTop + i * (rowH + rowGap) + (1 - p) * 14 * S;

    ctx.save();
    ctx.globalAlpha = p;
    roundRectPath(ctx, stageX + 34 * S, ry, stageW - 64 * S, rowH, 12 * S);
    ctx.fillStyle = lightTheme ? hexToRgba(accent, 0.06) : 'rgba(255,255,255,0.05)';
    ctx.fill();

    // Number circle
    const numR = Math.round(18 * S);
    const numCx = stageX + 64 * S;
    const numCy = ry + rowH / 2;
    ctx.fillStyle = i === 0 ? accent : accent2;
    ctx.beginPath();
    ctx.arc(numCx, numCy, numR, 0, Math.PI * 2);
    ctx.fill();

    drawSingleLineFit(ctx, String(i + 1), {
      id: `sc${sceneIdx}_cta_n_${i}`,
      x: numCx,
      y: numCy,
      maxWidth: numR * 1.5,
      fontSize: Math.round(17 * S),
      minFontSize: 13.5,
      fontWeight: 900,
      fontFamily: preset.typography.monoFont,
      color: '#FFFFFF',
      align: 'center',
      baseline: 'middle',
      collectBoxes,
    });

    drawWrappedText(ctx, bullets[i]!, {
      id: `sc${sceneIdx}_cta_b_${i}`,
      x: stageX + 98 * S,
      y: ry + Math.max(10 * S, (rowH - 28 * S) / 2),
      maxWidth: stageW - 142 * S,
      fontSize: Math.round(20 * S),
      fontWeight: 700,
      fontFamily: preset.typography.bodyFont,
      color: preset.palette.ink,
      maxLines: 2,
      collectBoxes,
    });
    ctx.restore();
  }

  // Pulsing Closing Action Pill
  const pulseScale = 1 + 0.015 * Math.sin(localT * 3.5);
  const pillW = Math.min(stageW * 0.65, 360 * S) * pulseScale;
  const pillH = Math.round(44 * S);
  const pillX = stageX + (stageW - pillW) / 2;
  const pillY = stageY + stageH - pillH - 20 * S;

  roundRectPath(ctx, pillX, pillY, pillW, pillH, 999);
  ctx.fillStyle = accent;
  ctx.fill();

  const ctaLabel = scene.metricValue?.trim() || 'FLOWFORGE STUDIO · 60FPS CODE EXPLAINER';
  drawSingleLineFit(ctx, ctaLabel, {
    id: `sc${sceneIdx}_cta_pill`,
    x: stageX + stageW / 2,
    y: pillY + pillH / 2,
    maxWidth: pillW - 28 * S,
    fontSize: Math.round(15.5 * S),
    minFontSize: 13.5,
    fontWeight: 800,
    fontFamily: preset.typography.monoFont,
    color: isLightHex(accent) ? '#0F172A' : '#FFFFFF',
    align: 'center',
    baseline: 'middle',
    collectBoxes,
  });
}

// ============================================================================
// Single Scene Composite Renderer
// ============================================================================

function renderSingleScene(
  ctx: CanvasRenderingContext2D,
  scene: ExplainerScene,
  preset: ExplainerStylePreset,
  width: number,
  height: number,
  sceneIdx: number,
  sceneCount: number,
  localT: number,
  durationSec: number,
  globalT: number,
  collectBoxes?: TextBox[],
): void {
  drawPresetBackground(ctx, preset, width, height, globalT, scene.seed);

  // Subtle deterministic virtual breathing camera (disabled when collecting strict QA boxes so bounds stay exact)
  const applyCam = !collectBoxes;
  ctx.save();
  if (applyCam) {
    const camZoom = 1 + 0.008 * Math.sin(localT * 0.75 + scene.seed * 0.01);
    const camPanX = Math.sin(localT * 0.42 + sceneIdx) * width * 0.0035;
    const camPanY = Math.cos(localT * 0.36 + sceneIdx) * height * 0.003;
    ctx.translate(width / 2 + camPanX, height / 2 + camPanY);
    ctx.scale(camZoom, camZoom);
    ctx.translate(-width / 2, -height / 2);
  }

  const layout = drawSceneHeader(
    ctx,
    scene,
    preset,
    width,
    height,
    sceneIdx,
    sceneCount,
    localT,
    collectBoxes,
  );

  switch (scene.templateId) {
    case 'hook_kinetic':
      renderHookKinetic(ctx, scene, preset, layout, localT, sceneIdx, collectBoxes);
      break;
    case 'vox_map_pins':
      renderVoxMapPins(ctx, scene, preset, layout, localT, sceneIdx, collectBoxes);
      break;
    case 'kurzgesagt_orbit':
      renderKurzgesagtOrbit(ctx, scene, preset, layout, localT, sceneIdx, collectBoxes);
      break;
    case 'system_arch_flow':
      renderSystemArchFlow(ctx, scene, preset, layout, localT, sceneIdx, collectBoxes);
      break;
    case 'code_terminal_diff':
      renderCodeTerminalDiff(ctx, scene, preset, layout, localT, sceneIdx, collectBoxes);
      break;
    case 'math_curve_graph':
      renderMathCurveGraph(ctx, scene, preset, layout, localT, sceneIdx, collectBoxes);
      break;
    case 'algo_sort_bars':
      renderAlgoSortBars(ctx, scene, preset, layout, localT, durationSec, sceneIdx, collectBoxes);
      break;
    case 'bar_chart_race':
      renderBarChartRace(ctx, scene, preset, layout, localT, sceneIdx, collectBoxes);
      break;
    case 'dossier_timeline':
      renderDossierTimeline(ctx, scene, preset, layout, localT, sceneIdx, collectBoxes);
      break;
    case 'bento_keynote_grid':
      renderBentoKeynoteGrid(ctx, scene, preset, layout, localT, sceneIdx, collectBoxes);
      break;
    case 'split_compare_vs':
      renderSplitCompareVs(ctx, scene, preset, layout, localT, sceneIdx, collectBoxes);
      break;
    case 'cta_takeaway_card':
      renderCtaTakeawayCard(ctx, scene, preset, layout, localT, sceneIdx, collectBoxes);
      break;
  }

  ctx.restore();
}

// ============================================================================
// Master Public Pure Function: renderExplainerFrame(ctx, project, tSec, opts)
// ============================================================================

export function renderExplainerFrame(
  ctx: CanvasRenderingContext2D,
  project: ExplainerProject,
  tSec: number,
  opts?: RenderFrameOptions,
): void {
  const width = ctx.canvas.width;
  const height = ctx.canvas.height;
  const preset = getExplainerStylePreset(project.stylePresetId);
  const timeline = computeSceneTimeline(project.scenes);

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  if (timeline.length === 0) {
    drawPresetBackground(ctx, preset, width, height, Math.max(0, tSec), 1001);
    drawSingleLineFit(ctx, project.title || 'FlowForge Explainer Studio 60fps', {
      id: 'empty_title',
      x: width / 2,
      y: height / 2,
      maxWidth: width * 0.8,
      fontSize: Math.round((Math.min(width, height) / 720) * 38),
      fontWeight: 800,
      fontFamily: preset.typography.displayFont,
      color: preset.palette.ink,
      align: 'center',
      baseline: 'middle',
      collectBoxes: opts?.collectBoxes,
    });
    ctx.restore();
    return;
  }

  const totalDur = timeline[timeline.length - 1]!.endSec;
  const clampedT = Math.max(0, Math.min(totalDur - 0.0001, tSec));

  let activeIdx = timeline.length - 1;
  for (let i = 0; i < timeline.length; i++) {
    if (clampedT < timeline[i]!.endSec) {
      activeIdx = i;
      break;
    }
  }

  const current = timeline[activeIdx]!;
  const localT = Math.max(0, clampedT - current.startSec);
  const transition = current.scene.transition ?? 'fade';
  const transDur = Math.min(0.42, current.durationSec * 0.22);

  if (activeIdx > 0 && transition !== 'cut' && localT < transDur && !opts?.collectBoxes) {
    const prev = timeline[activeIdx - 1]!;
    const p = easeOutCubic(localT / transDur);

    if (transition === 'fade') {
      renderSingleScene(
        ctx,
        prev.scene,
        preset,
        width,
        height,
        prev.index,
        timeline.length,
        prev.durationSec,
        prev.durationSec,
        clampedT,
      );
      ctx.save();
      ctx.globalAlpha = p;
      renderSingleScene(
        ctx,
        current.scene,
        preset,
        width,
        height,
        current.index,
        timeline.length,
        localT,
        current.durationSec,
        clampedT,
      );
      ctx.restore();
    } else if (transition === 'slide_left') {
      ctx.save();
      ctx.translate(-width * p, 0);
      renderSingleScene(
        ctx,
        prev.scene,
        preset,
        width,
        height,
        prev.index,
        timeline.length,
        prev.durationSec,
        prev.durationSec,
        clampedT,
      );
      ctx.restore();

      ctx.save();
      ctx.translate(width * (1 - p), 0);
      renderSingleScene(
        ctx,
        current.scene,
        preset,
        width,
        height,
        current.index,
        timeline.length,
        localT,
        current.durationSec,
        clampedT,
      );
      ctx.restore();
    } else if (transition === 'zoom_push') {
      ctx.save();
      const prevScale = lerp(1, 1.07, p);
      ctx.translate(width / 2, height / 2);
      ctx.scale(prevScale, prevScale);
      ctx.translate(-width / 2, -height / 2);
      ctx.globalAlpha = 1 - p;
      renderSingleScene(
        ctx,
        prev.scene,
        preset,
        width,
        height,
        prev.index,
        timeline.length,
        prev.durationSec,
        prev.durationSec,
        clampedT,
      );
      ctx.restore();

      ctx.save();
      const currScale = lerp(0.94, 1, p);
      ctx.translate(width / 2, height / 2);
      ctx.scale(currScale, currScale);
      ctx.translate(-width / 2, -height / 2);
      ctx.globalAlpha = p;
      renderSingleScene(
        ctx,
        current.scene,
        preset,
        width,
        height,
        current.index,
        timeline.length,
        localT,
        current.durationSec,
        clampedT,
      );
      ctx.restore();
    } else if (transition === 'wipe') {
      renderSingleScene(
        ctx,
        prev.scene,
        preset,
        width,
        height,
        prev.index,
        timeline.length,
        prev.durationSec,
        prev.durationSec,
        clampedT,
      );
      const wipeX = width * p;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, wipeX, height);
      ctx.clip();
      renderSingleScene(
        ctx,
        current.scene,
        preset,
        width,
        height,
        current.index,
        timeline.length,
        localT,
        current.durationSec,
        clampedT,
      );
      ctx.restore();
      ctx.fillStyle = current.scene.accentColor || preset.palette.accent;
      ctx.fillRect(wipeX - 3, 0, 6, height);
    }
  } else {
    renderSingleScene(
      ctx,
      current.scene,
      preset,
      width,
      height,
      current.index,
      timeline.length,
      localT,
      current.durationSec,
      clampedT,
      opts?.collectBoxes,
    );
  }

  // Subtle bottom timeline progress hairline
  if (opts?.showSceneProgressBar !== false && totalDur > 0) {
    const barH = Math.max(3, Math.round((Math.min(width, height) / 720) * 4));
    ctx.fillStyle = hexToRgba(preset.palette.ink, 0.14);
    ctx.fillRect(0, height - barH, width, barH);
    ctx.fillStyle = current.scene.accentColor || preset.palette.accent;
    ctx.fillRect(0, height - barH, width * clamp01(clampedT / totalDur), barH);
  }

  ctx.restore();
}

// ============================================================================
// Built-in Readcheck Visual QA (Edge Clipping + Pairwise Text Overlap IoU)
// ============================================================================

function computeBoxIoU(a: TextBox, b: TextBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const interW = x2 - x1;
  const interH = y2 - y1;
  if (interW <= 0 || interH <= 0) return 0;
  const interArea = interW * interH;
  const unionArea = a.w * a.h + b.w * b.h - interArea;
  return unionArea > 0 ? interArea / unionArea : 0;
}

export function runExplainerReadcheck(project: ExplainerProject): ExplainerReadcheckReport {
  const { width, height } = resolveExplainerDimensions(project.aspectRatio, '720p');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const timeline = computeSceneTimeline(project.scenes);
  const issues: ExplainerReadcheckIssue[] = [];
  let maxIoU = 0;

  if (ctx) {
    const edgePad = 10;
    for (const win of timeline) {
      const boxes: TextBox[] = [];
      const sampleT = win.startSec + win.durationSec * 0.65;
      renderExplainerFrame(ctx, project, sampleT, {
        collectBoxes: boxes,
        showSceneProgressBar: false,
      });

      // 1. Edge clipping & tiny text check
      for (const box of boxes) {
        if (
          box.x < edgePad ||
          box.y < edgePad ||
          box.x + box.w > width - edgePad ||
          box.y + box.h > height - edgePad
        ) {
          issues.push({
            sceneId: win.scene.id,
            sceneIndex: win.index,
            kind: 'frame_clip',
            severity: 'fail',
            boxA: box.label,
            message: `Cảnh ${win.index + 1}: chữ "${box.label}" chạm sát hoặc vượt mép khung hình.`,
          });
        }
        if (box.fontSize < 12.5) {
          issues.push({
            sceneId: win.scene.id,
            sceneIndex: win.index,
            kind: 'tiny_text',
            severity: 'warn',
            boxA: box.label,
            message: `Cảnh ${win.index + 1}: chữ "${box.label}" cỡ nhỏ (${box.fontSize.toFixed(1)}px).`,
          });
        }
      }

      // 2. Pairwise text collision check (IoU > 0.25 fails, > 0.14 warns)
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i]!;
          const b = boxes[j]!;
          const iou = computeBoxIoU(a, b);
          if (iou > maxIoU) maxIoU = iou;
          if (iou > 0.25) {
            issues.push({
              sceneId: win.scene.id,
              sceneIndex: win.index,
              kind: 'text_overlap',
              severity: 'fail',
              iou: Math.round(iou * 1000) / 1000,
              boxA: a.label,
              boxB: b.label,
              message: `Cảnh ${win.index + 1}: "${a.label}" đè lên "${b.label}" (IoU ${(iou * 100).toFixed(0)}%).`,
            });
          } else if (iou > 0.14) {
            issues.push({
              sceneId: win.scene.id,
              sceneIndex: win.index,
              kind: 'text_overlap',
              severity: 'warn',
              iou: Math.round(iou * 1000) / 1000,
              boxA: a.label,
              boxB: b.label,
              message: `Cảnh ${win.index + 1}: "${a.label}" gần sát "${b.label}" (IoU ${(iou * 100).toFixed(0)}%).`,
            });
          }
        }
      }
    }
  }

  const hasFail = issues.some((it) => it.severity === 'fail');
  const hasWarn = issues.some((it) => it.severity === 'warn');

  return {
    passed: !hasFail,
    status: hasFail ? 'fail' : hasWarn ? 'warn' : 'pass',
    checkedScenes: timeline.length,
    maxIoU: Math.round(maxIoU * 1000) / 1000,
    issues,
    checkedAt: new Date().toISOString(),
  };
}

// ============================================================================
// Deterministic 60fps MP4 Frame-Stepping Exporter -> Hono MJPEG Pipe
// ============================================================================

function canvasToJpegBytesSync(canvas: HTMLCanvasElement, quality = 0.88): Uint8Array {
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Không thể chụp khung hình JPEG từ Canvas.');
  }
  const binary = window.atob(dataUrl.slice(commaIdx + 1));
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  if (bytes.byteLength < 2 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error('Dữ liệu khung hình JPEG từ Canvas không hợp lệ.');
  }
  return bytes;
}

function concatUint8Arrays(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

export async function exportExplainerFramesToServer(
  opts: ExportExplainerFramesOptions,
): Promise<FinishExplainerRenderResponse> {
  const startedAt = performance.now();
  const { width, height } = resolveExplainerDimensions(opts.project.aspectRatio, opts.resolutionTier);
  const totalDurationSec = Math.max(2, computeExplainerDurationSec(opts.project.scenes));
  const totalFrames = Math.max(1, Math.min(3600, Math.round(totalDurationSec * opts.fps)));

  opts.onProgress?.({
    phase: 'starting',
    renderedFrames: 0,
    totalFrames,
    percent: 0,
    chunksUploaded: 0,
    elapsedMs: 0,
    message: `Khởi tạo phiên FFmpeg ${width}×${height} @ ${opts.fps}fps...`,
  });

  const session = await startExplainerRender(
    {
      projectId: opts.project.id,
      width,
      height,
      fps: opts.fps,
      totalFrames,
      includeVoiceover: opts.includeVoiceover,
      generateTts: opts.generateTts,
      voiceName: opts.voiceName,
      bgmPath: opts.bgmPath,
      bgmVolumeDb: opts.bgmVolumeDb,
      duckBgm: opts.duckBgm,
      normalizeLoudness: opts.normalizeLoudness,
      burnSubtitles: opts.burnSubtitles,
      subtitlePreset: opts.subtitlePreset,
    },
    opts.signal,
  );

  const canvas = document.createElement('canvas');
  canvas.width = session.width;
  canvas.height = session.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    await abortExplainerRender(session.sessionId).catch(() => {});
    throw new Error('Trình duyệt không hỗ trợ Canvas 2D Context để xuất khung hình.');
  }

  const batchFramesTarget = 10;
  const progressTickFrames = 5;
  const maxSafeChunkBytes = Math.min(session.maxChunkBytes - 512 * 1024, 14 * 1024 * 1024);
  let batch: Uint8Array[] = [];
  let batchBytes = 0;
  let chunksUploaded = 0;

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (opts.signal?.aborted) {
        await abortExplainerRender(session.sessionId).catch(() => {});
        opts.onProgress?.({
          phase: 'aborted',
          renderedFrames: i,
          totalFrames,
          percent: Math.round((i / totalFrames) * 100),
          chunksUploaded,
          elapsedMs: Math.round(performance.now() - startedAt),
          message: 'Đã hủy quá trình xuất video 60fps.',
        });
        throw new DOMException('Render aborted by user', 'AbortError');
      }

      const tSec = i / opts.fps;
      renderExplainerFrame(ctx, opts.project, tSec);
      const jpegBytes = canvasToJpegBytesSync(canvas, 0.88);
      let uploadedChunk = false;

      if (batch.length > 0 && batchBytes + jpegBytes.byteLength > maxSafeChunkBytes) {
        await uploadExplainerRenderChunk(session.sessionId, concatUint8Arrays(batch), opts.signal);
        chunksUploaded += 1;
        uploadedChunk = true;
        batch = [];
        batchBytes = 0;
      }

      batch.push(jpegBytes);
      batchBytes += jpegBytes.byteLength;

      const doneFrames = i + 1;
      if (batch.length >= batchFramesTarget || i === totalFrames - 1) {
        await uploadExplainerRenderChunk(session.sessionId, concatUint8Arrays(batch), opts.signal);
        chunksUploaded += 1;
        uploadedChunk = true;
        batch = [];
        batchBytes = 0;
      }

      if (uploadedChunk || doneFrames % progressTickFrames === 0 || doneFrames === totalFrames) {
        const pct = Math.min(92, Math.round((doneFrames / totalFrames) * 92));
        opts.onProgress?.({
          phase: 'rendering',
          renderedFrames: doneFrames,
          totalFrames,
          percent: pct,
          chunksUploaded,
          elapsedMs: Math.round(performance.now() - startedAt),
          message: `Đang render frame ${doneFrames}/${totalFrames} (${opts.fps}fps)...`,
        });

        // Yield to UI event loop every 5 frames or after each chunk upload for smooth live progress
        await new Promise<void>((r) => window.setTimeout(r, 0));
      }
    }

    opts.onProgress?.({
      phase: 'encoding',
      renderedFrames: totalFrames,
      totalFrames,
      percent: 95,
      chunksUploaded,
      elapsedMs: Math.round(performance.now() - startedAt),
      message: opts.burnSubtitles
        ? 'FFmpeg đang đóng gói H.264, hòa âm -14 LUFS và đốt phụ đề .ass...'
        : 'FFmpeg đang hoàn thiện tệp MP4 H.264 chuẩn 60fps...',
    });

    const result = await finishExplainerRender(session.sessionId, opts.signal);

    opts.onProgress?.({
      phase: 'done',
      renderedFrames: totalFrames,
      totalFrames,
      percent: 100,
      chunksUploaded,
      elapsedMs: Math.round(performance.now() - startedAt),
      message: `Hoàn tất xuất MP4 ${result.metrics.width}×${result.metrics.height} (${result.metrics.fps}fps)!`,
    });

    return result;
  } catch (err) {
    if (!(err instanceof DOMException && err.name === 'AbortError')) {
      await abortExplainerRender(session.sessionId).catch(() => {});
    }
    throw err;
  }
}
