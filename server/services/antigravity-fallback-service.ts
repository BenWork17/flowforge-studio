import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AntigravityAnimateScenesRequest,
  AntigravityIngestItem,
  AntigravityIngestRequest,
  AntigravityIngestResponse,
  AntigravityProductionMode,
  AntigravityPromptPackResponse,
  AntigravityShotSpec,
  AspectRatio,
  BibleAssetType,
  CameraMovement,
  ShotOperationMode,
} from '@shared/index';
import { loadSecrets, resolveDataPaths } from '../db/client';
import type { RunSseHub } from '../engine/sse-hub';
import {
  assertSafePathWithin,
  extractCleanLastFrame,
  probeMedia,
  toArtifactUrl,
  toArtifactUrlIfWithin,
} from './ffmpeg-service';

const execFileAsync = promisify(execFile);

export class AntigravityFallbackError extends Error {
  readonly status: 400 | 403 | 404 | 500;
  readonly code: string;

  constructor(message: string, status: 400 | 403 | 404 | 500 = 400, code = 'ANTIGRAVITY_ERROR') {
    super(message);
    this.name = 'AntigravityFallbackError';
    this.status = status;
    this.code = code;
  }
}

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sanitizeSlug(input: string, fallback = 'item'): string {
  const cleaned = input.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 64) || fallback;
}

function deriveShortSideResolutionTier(width: number, height: number): '360p' | '720p' | '1080p' | '4k' {
  const shortSide = Math.min(Math.max(0, width), Math.max(0, height));
  if (shortSide >= 2160) return '4k';
  if (shortSide >= 1080) return '1080p';
  if (shortSide >= 720) return '720p';
  return '360p';
}

export function resolveAntigravityInboxDir(episodeId: string, overrideDataDir?: string): string {
  const { dataDir } = resolveDataPaths(overrideDataDir);
  const dir = path.join(dataDir, 'antigravity-inbox', sanitizeSlug(episodeId, 'episode'));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function assertRealPathWithinBase(baseDir: string, candidatePath: string): string {
  const checked = assertSafePathWithin(baseDir, candidatePath);
  const realBase = fs.realpathSync.native(path.resolve(baseDir));
  const realCandidate = fs.realpathSync.native(checked);
  const rel = path.relative(realBase, realCandidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new AntigravityFallbackError('Forbidden symlink/junction escape outside allowed root.', 403, 'FORBIDDEN_PATH');
  }
  return realCandidate;
}

function assertAllowedLocalFile(filePath: string, overrideDataDir?: string): string {
  const { dataDir } = resolveDataPaths(overrideDataDir);
  const secrets = loadSecrets(overrideDataDir);
  const allowedRoots = [dataDir];
  if (secrets.allowedDownloadsDir && fs.existsSync(secrets.allowedDownloadsDir)) {
    allowedRoots.push(secrets.allowedDownloadsDir);
  }
  for (const root of allowedRoots) {
    try {
      const candidate = assertSafePathWithin(root, filePath);
      if (fs.existsSync(candidate)) {
        return assertRealPathWithinBase(root, candidate);
      }
    } catch {
      // try next root
    }
  }
  throw new AntigravityFallbackError(
    `File path "${filePath}" must exist inside FlowForge dataDir (e.g. data/antigravity-inbox/) or allowedDownloadsDir.`,
    403,
    'FORBIDDEN_PATH',
  );
}

interface EpisodeBundle {
  episode: Record<string, unknown>;
  series: Record<string, unknown>;
  channel: Record<string, unknown>;
  bible: Record<string, unknown> | null;
  assets: Array<Record<string, unknown>>;
  shots: Array<Record<string, unknown>>;
}

function loadEpisodeBundle(db: DatabaseSync, episodeId: string): EpisodeBundle {
  const episode = db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as
    | Record<string, unknown>
    | undefined;
  if (!episode) {
    throw new AntigravityFallbackError(`Episode "${episodeId}" not found.`, 404, 'EPISODE_NOT_FOUND');
  }
  const series = db.prepare('SELECT * FROM series WHERE id = ?').get(String(episode.series_id)) as
    | Record<string, unknown>
    | undefined;
  if (!series) {
    throw new AntigravityFallbackError(`Series for episode "${episodeId}" not found.`, 404, 'SERIES_NOT_FOUND');
  }
  const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(String(series.channel_id)) as
    | Record<string, unknown>
    | undefined;
  if (!channel) {
    throw new AntigravityFallbackError(`Channel for series "${series.id}" not found.`, 404, 'CHANNEL_NOT_FOUND');
  }

  let bible: Record<string, unknown> | null = null;
  if (series.bible_id) {
    bible =
      (db.prepare('SELECT * FROM visual_bibles WHERE id = ?').get(String(series.bible_id)) as
        | Record<string, unknown>
        | undefined) ?? null;
  }
  if (!bible) {
    bible =
      (db
        .prepare('SELECT * FROM visual_bibles WHERE channel_id = ? ORDER BY updated_at DESC LIMIT 1')
        .get(String(channel.id)) as Record<string, unknown> | undefined) ?? null;
  }

  const assets = bible
    ? (db
        .prepare('SELECT * FROM bible_assets WHERE bible_id = ? ORDER BY created_at ASC')
        .all(String(bible.id)) as Array<Record<string, unknown>>)
    : [];

  const shots = db
    .prepare('SELECT * FROM shots WHERE episode_id = ? ORDER BY shot_index ASC')
    .all(episodeId) as Array<Record<string, unknown>>;

  return { episode, series, channel, bible, assets, shots };
}

function buildMasterPromptText(params: {
  episodeId: string;
  episodeTitle: string;
  seriesTitle: string;
  channelName: string;
  aspectRatio: AspectRatio;
  targetModel: string;
  mode: AntigravityProductionMode;
  inboxDir: string;
  styleToken: string;
  lightingLock: string;
  negativePromptGlobal: string;
  referenceAssets: AntigravityPromptPackResponse['referenceAssets'];
  shotSpecs: AntigravityShotSpec[];
  ingestEndpoint: string;
  animateEndpoint: string;
}): string {
  const modeTitle =
    params.mode === 'code_60fps'
      ? 'Code Animation 60fps (HTML5 Canvas2D / Three.js -> FFmpeg 60fps MP4)'
      : params.mode === 'storyboard_cinema'
        ? 'Storyboard Cinema (Ảnh Keyframe chuẩn Visual Bible + FFmpeg Camera Motion)'
        : 'Hybrid Anime & Motion (Ảnh Keyframe đồng nhất nhân vật + FFmpeg Camera Motion & FX)';

  const refBlock =
    params.referenceAssets.length > 0
      ? params.referenceAssets
          .map(
            (a, idx) =>
              `${idx + 1}. **${a.name}** (${a.assetType}/${a.roleTag || 'REF'})\n   - File ảnh gốc cục bộ: \`${a.filePath || '(chưa tải ảnh)'}\``,
          )
          .join('\n')
      : '- *(Chưa có ảnh Visual Bible — tạo mới nhất quán theo Style Token bên dưới)*';

  const shotsBlock = params.shotSpecs
    .map((s) => {
      const refs = s.referenceAssets.map((r) => r.name).join(', ') || 'Theo Style chung';
      return [
        `### Cảnh ${s.shotIndex + 1} · \`${s.shotCode}\` (${s.durationSec}s · Camera: \`${s.cameraMovement}\`)`,
        `- **Nhân vật / Bối cảnh:** ${refs}`,
        `- **Lời dẫn Tiếng Việt:** ${s.narrationVi || '(không có)'}`,
        `- **Prompt hình ảnh (EN):** ${s.compiledPrompt}`,
        `- **Đường dẫn ảnh Keyframe mục tiêu:** \`${s.targetKeyframePath}\``,
        `- **Đường dẫn video MP4 mục tiêu:** \`${s.targetMp4Path}\``,
      ].join('\n');
    })
    .join('\n\n');

  const modeInstructions =
    params.mode === 'code_60fps'
      ? [
          '1. Dùng pure **HTML5 Canvas2D / SVG / Three.js** (`render(t)` xác định theo thời gian, không `Math.random()`) tạo từng cảnh ở `60fps` chuẩn tỉ lệ `' +
            params.aspectRatio +
            '`, chữ tiếng Việt sắc nét và đúng bảng màu của Series.',
          '2. Xuất từng cảnh thành file MP4 chuẩn H.264 `yuv420p` đúng tên vào thư mục `' + params.inboxDir + '` (`E01-SH01.mp4`, ...).',
          '3. Gọi API nạp tự động bên dưới để đưa toàn bộ clip vào **FlowForge Bridge** (`$0` tín dụng Google Flow).',
        ].join('\n')
      : [
          '1. Đọc kỹ các ảnh tham chiếu gốc (nếu có) và khóa tuyệt đối **Visual Style + Trang phục + Khuôn mặt** xuyên suốt tất cả các cảnh.',
          '2. Dùng công cụ sinh ảnh (`image-generator`) tạo ảnh Keyframe `16:9`/`9:16` sắc nét cho từng cảnh và lưu đúng vào đường dẫn Keyframe mục tiêu trong `' +
            params.inboxDir +
            '`.',
          '3. Gọi thẳng API dựng chuyển động camera FFmpeg cục bộ **`POST ' +
            params.animateEndpoint +
            '`** truyền danh sách `{ shotCode, imagePath, cameraMovement, fxPreset }` — FlowForge sẽ tự động tạo chuyển động máy quay mượt (dolly-in/pan/zoom/bounce), gắn nhạc nền dịu, tách `last_frame.png` và nạp thẳng vào `/bridge` (`$0` tín dụng Google Flow, `0` watermark)!',
        ].join('\n');

  return [
    `# GÓI LỆNH SẢN XUẤT VIDEO TRONG ANTIGRAVITY (${params.targetModel} · $0 TÍN DỤNG GOOGLE FLOW)`,
    '',
    `> Hãy đóng vai đạo diễn kiêm kỹ sư dựng phim trong **Antigravity** sử dụng model **${params.targetModel}** để sản xuất trọn bộ các cảnh cho tập phim bên dưới mà **không cần Google Flow**.`,
    '',
    '## 1. Thông Tin Dự Án & Phong Cách Hình Ảnh (Visual Bible Lock)',
    `- **Kênh / Series:** ${params.channelName} — **${params.seriesTitle}**`,
    `- **Tập phim:** ${params.episodeTitle} (\`episodeId: ${params.episodeId}\`)`,
    `- **Chế độ sản xuất:** ${modeTitle}`,
    `- **Tỉ lệ khung hình:** \`${params.aspectRatio}\` · **Số cảnh:** ${params.shotSpecs.length}`,
    `- **Style Token:** ${params.styleToken}`,
    `- **Ánh sáng (Lighting Lock):** ${params.lightingLock}`,
    `- **Tránh (Negative):** ${params.negativePromptGlobal}`,
    `- **Thư mục đích cục bộ (Inbox):** \`${params.inboxDir}\``,
    '',
    '## 2. Ảnh Tham Chiếu Nhân Vật & Bối Cảnh Gốc',
    refBlock,
    '',
    '## 3. Quy Trình Thực Thi Tự Động Trong Antigravity',
    modeInstructions,
    '',
    '### Lệnh Nạp Tự Động Vào FlowForge Studio Sau Khi Xuất Xong',
    '```json',
    `POST ${params.ingestEndpoint}`,
    JSON.stringify(
      {
        scanInbox: true,
        approveImmediately: true,
        modelLabel: params.targetModel,
      },
      null,
      2,
    ),
    '```',
    '',
    '## 4. Danh Sách Chi Tiết Từng Cảnh Cần Sản Xuất',
    shotsBlock,
    '',
  ].join('\n');
}

export function buildAntigravityPromptPack(
  db: DatabaseSync,
  episodeId: string,
  opts: {
    mode?: AntigravityProductionMode;
    targetModel?: string;
    serverOrigin?: string;
    overrideDataDir?: string;
  } = {},
): AntigravityPromptPackResponse {
  const { artifactsDir } = resolveDataPaths(opts.overrideDataDir);
  const { episode, series, channel, bible, assets, shots } = loadEpisodeBundle(db, episodeId);

  const mode: AntigravityProductionMode = opts.mode ?? 'hybrid_anime_motion';
  const targetModel = (opts.targetModel?.trim() || 'Gemini 4 Neon (XHigh)').slice(0, 80);
  const origin = (opts.serverOrigin?.trim() || 'http://127.0.0.1:3001').replace(/\/+$/, '');
  const inboxDir = resolveAntigravityInboxDir(episodeId, opts.overrideDataDir);

  const referenceAssets = assets.map((a) => {
    const filePath = String(a.file_path ?? '');
    const previewUrl =
      toArtifactUrlIfWithin(artifactsDir, filePath) ?? String(a.preview_url ?? '');
    return {
      id: String(a.id),
      name: String(a.name),
      assetType: String(a.asset_type ?? 'character') as BibleAssetType,
      roleTag: String(a.role_tag ?? ''),
      filePath,
      previewUrl,
    };
  });
  const assetById = new Map(referenceAssets.map((a) => [a.id, a]));

  const takesCountByShot = new Map<string, number>();
  const takeRows = db
    .prepare(
      `SELECT shot_id, COUNT(*) AS cnt FROM render_takes
       WHERE shot_id IN (SELECT id FROM shots WHERE episode_id = ?) AND status != 'rejected'
       GROUP BY shot_id`,
    )
    .all(episodeId) as Array<{ shot_id: string; cnt: number }>;
  for (const r of takeRows) {
    takesCountByShot.set(String(r.shot_id), Number(r.cnt ?? 0));
  }

  const shotSpecs: AntigravityShotSpec[] = shots.map((sh) => {
    const shotId = String(sh.id);
    const shotCode = String(sh.shot_code);
    const refIds = safeJson<string[]>(sh.reference_asset_ids_json, []);
    const promptDna = safeJson<Record<string, unknown>>(sh.prompt_dna_json, {});
    const compiledPrompt =
      String(promptDna.compiledPrompt ?? '').trim() ||
      [promptDna.subject, promptDna.action, promptDna.environment].filter(Boolean).join('. ');
    const safeCode = sanitizeSlug(shotCode, `shot_${Number(sh.shot_index) + 1}`);
    const shotRefs = refIds
      .map((id) => assetById.get(id))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    return {
      shotId,
      shotCode,
      shotIndex: Number(sh.shot_index ?? 0),
      durationSec: Number(sh.duration_sec ?? 6),
      cameraMovement: String(sh.camera_movement ?? 'dolly_in') as CameraMovement,
      operationMode: String(sh.operation_mode ?? 'ingredients_to_video') as ShotOperationMode,
      narrationVi: String(sh.narration_vi ?? ''),
      subtitleText: String(sh.subtitle_text ?? sh.narration_vi ?? ''),
      compiledPrompt,
      referenceAssets: shotRefs.length > 0 ? shotRefs : referenceAssets.slice(0, 3),
      targetMp4Path: path.join(inboxDir, `${safeCode}.mp4`),
      targetKeyframePath: path.join(inboxDir, `${safeCode}_keyframe.jpg`),
      hasTake: (takesCountByShot.get(shotId) ?? 0) > 0,
    };
  });

  const aspectRatio = (String(series.aspect_ratio ?? '16:9') as AspectRatio) || '16:9';
  const styleToken = String(bible?.style_token ?? '2D cinematic animation, rich colors');
  const lightingLock = String(bible?.lighting_lock ?? 'Warm balanced cinematic lighting');
  const negativePromptGlobal = String(
    bible?.negative_prompt_global ?? 'blurry, watermark, distorted text, morphing limbs',
  );
  const ingestEndpoint = `${origin}/api/bridge/episodes/${encodeURIComponent(episodeId)}/antigravity-ingest`;
  const animateEndpoint = `${origin}/api/bridge/episodes/${encodeURIComponent(episodeId)}/antigravity-animate-scenes`;

  const masterPrompt = buildMasterPromptText({
    episodeId,
    episodeTitle: String(episode.title),
    seriesTitle: String(series.title),
    channelName: String(channel.name),
    aspectRatio,
    targetModel,
    mode,
    inboxDir,
    styleToken,
    lightingLock,
    negativePromptGlobal,
    referenceAssets,
    shotSpecs,
    ingestEndpoint,
    animateEndpoint,
  });

  const promptFilePath = path.join(inboxDir, 'ANTIGRAVITY_PROMPT.md');
  const manifestPath = path.join(inboxDir, 'manifest.json');
  fs.writeFileSync(promptFilePath, masterPrompt, 'utf-8');
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        episodeId,
        episodeTitle: String(episode.title),
        seriesId: String(series.id),
        seriesTitle: String(series.title),
        channelName: String(channel.name),
        aspectRatio,
        targetModel,
        mode,
        inboxDir,
        ingestEndpoint,
        animateEndpoint,
        referenceAssets,
        shotSpecs,
        generatedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
    'utf-8',
  );

  const inboxMp4Count = fs.existsSync(inboxDir)
    ? fs.readdirSync(inboxDir).filter((f) => /\.mp4$/i.test(f)).length
    : 0;

  return {
    ok: true,
    episodeId,
    episodeTitle: String(episode.title),
    seriesId: String(series.id),
    seriesTitle: String(series.title),
    channelName: String(channel.name),
    aspectRatio,
    targetModel,
    mode,
    inboxDir,
    promptFilePath,
    manifestPath,
    ingestEndpoint,
    animateEndpoint,
    styleToken,
    lightingLock,
    negativePromptGlobal,
    referenceAssets,
    shotSpecs,
    masterPrompt,
    inboxMp4Count,
  };
}

function buildZoompanFilter(
  cameraMovement: CameraMovement,
  width: number,
  height: number,
  fps: number,
  totalFrames: number,
  fxPreset: 'none' | 'anime_sparkle' | 'sunset_glow' | 'comic_bounce',
): string {
  const safeFrames = Math.max(24, totalFrames);
  const superW = width * 2;
  const superH = height * 2;

  let zExpr = `1+0.12*on/${safeFrames}`;
  let xExpr = 'iw/2-(iw/zoom/2)';
  let yExpr = 'ih/2-(ih/zoom/2)';

  switch (cameraMovement) {
    case 'dolly_in':
    case 'zoom_in':
      zExpr = `min(1.18,1+0.16*on/${safeFrames})`;
      break;
    case 'dolly_out':
    case 'zoom_out':
      zExpr = `max(1.0,1.16-0.16*on/${safeFrames})`;
      break;
    case 'pan_right':
      zExpr = '1.14';
      xExpr = `(iw-iw/zoom)*(on/${safeFrames})`;
      yExpr = 'ih/2-(ih/zoom/2)';
      break;
    case 'pan_left':
      zExpr = '1.14';
      xExpr = `(iw-iw/zoom)*(1-on/${safeFrames})`;
      yExpr = 'ih/2-(ih/zoom/2)';
      break;
    case 'tilt_up':
      zExpr = '1.14';
      xExpr = 'iw/2-(iw/zoom/2)';
      yExpr = `(ih-ih/zoom)*(1-on/${safeFrames})`;
      break;
    case 'tilt_down':
      zExpr = '1.14';
      xExpr = 'iw/2-(iw/zoom/2)';
      yExpr = `(ih-ih/zoom)*(on/${safeFrames})`;
      break;
    case 'handheld_micro':
      zExpr = `1.08+0.02*sin(on*0.18)`;
      xExpr = `iw/2-(iw/zoom/2)+10*sin(on*0.21)`;
      yExpr = `ih/2-(ih/zoom/2)+7*cos(on*0.17)`;
      break;
    case 'orbit_slow':
    case 'orbit_360_rapid':
      zExpr = `1.12+0.03*sin(on*0.09)`;
      xExpr = `iw/2-(iw/zoom/2)+24*sin(on*0.06)`;
      yExpr = `ih/2-(ih/zoom/2)+10*cos(on*0.05)`;
      break;
    case 'static':
    default:
      zExpr = `1+0.05*on/${safeFrames}`;
      break;
  }

  if (fxPreset === 'comic_bounce') {
    zExpr = `1.07+0.035*abs(sin(on*0.16))`;
    yExpr = `ih/2-(ih/zoom/2)+8*sin(on*0.24)`;
  }

  const filters = [
    `scale=${superW}:${superH}:force_original_aspect_ratio=increase`,
    `crop=${superW}:${superH}`,
    `zoompan=z='${zExpr}':x='${xExpr}':y='${yExpr}':d=${safeFrames}:s=${width}x${height}:fps=${fps}`,
    'setsar=1',
  ];

  if (fxPreset === 'anime_sparkle') {
    filters.push('eq=saturation=1.10:contrast=1.04:brightness=0.02');
  } else if (fxPreset === 'sunset_glow') {
    filters.push('colorbalance=rs=0.07:gs=0.02:bs=-0.04', 'eq=saturation=1.08');
  }

  const fadeOutStart = Math.max(0.2, safeFrames / fps - 0.25);
  filters.push(`fade=t=in:st=0:d=0.22`, `fade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.22`, 'format=yuv420p');

  return filters.join(',');
}

export async function animateKeyframeToMp4(opts: {
  imagePath: string;
  outMp4Path: string;
  width: number;
  height: number;
  durationSec: number;
  fps: 24 | 30 | 60;
  cameraMovement: CameraMovement;
  fxPreset: 'none' | 'anime_sparkle' | 'sunset_glow' | 'comic_bounce';
  addAmbientBed: boolean;
  shotIndex?: number;
}): Promise<string> {
  fs.mkdirSync(path.dirname(opts.outMp4Path), { recursive: true });
  const totalFrames = Math.max(24, Math.round(opts.durationSec * opts.fps));
  const vf = buildZoompanFilter(
    opts.cameraMovement,
    opts.width,
    opts.height,
    opts.fps,
    totalFrames,
    opts.fxPreset,
  );

  // Soft warm pentatonic ambient chord pad (very gentle -28dB) when addAmbientBed=true, else clean anullsrc
  const baseNotes = [261.63, 293.66, 329.63, 392.0, 440.0, 329.63];
  const rootHz = baseNotes[(opts.shotIndex ?? 0) % baseNotes.length] ?? 261.63;
  const fifthHz = (rootHz * 1.498).toFixed(2);
  const octHz = (rootHz * 2.0).toFixed(2);
  const audioInput = opts.addAmbientBed
    ? `aevalsrc=0.035*(sin(2*PI*${rootHz.toFixed(2)}*t)+0.55*sin(2*PI*${fifthHz}*t)+0.3*sin(2*PI*${octHz}*t))*(0.55+0.45*sin(2*PI*0.35*t)):s=44100:c=stereo:d=${opts.durationSec.toFixed(3)}`
    : `anullsrc=r=44100:cl=stereo:d=${opts.durationSec.toFixed(3)}`;

  const fadeOutAudio = Math.max(0.1, opts.durationSec - 0.35);
  const af = opts.addAmbientBed
    ? `lowpass=f=1400,afade=t=in:st=0:d=0.35,afade=t=out:st=${fadeOutAudio.toFixed(3)}:d=0.35`
    : 'anull';

  const args = [
    '-y',
    '-i',
    opts.imagePath,
    '-f',
    'lavfi',
    '-i',
    audioInput,
    '-vf',
    vf,
    '-af',
    af,
    '-t',
    opts.durationSec.toFixed(3),
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '19',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(opts.fps),
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-shortest',
    '-movflags',
    '+faststart',
    opts.outMp4Path,
  ];

  await execFileAsync('ffmpeg', args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 120_000 });
  return opts.outMp4Path;
}

async function ingestSingleAntigravityMp4(
  db: DatabaseSync,
  shot: Record<string, unknown>,
  episodeId: string,
  sourceMp4Path: string,
  approveImmediately: boolean,
  sseHub?: RunSseHub,
  overrideDataDir?: string,
): Promise<AntigravityIngestItem> {
  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const shotId = String(shot.id);
  const shotCode = String(shot.shot_code);

  const countRow = db
    .prepare('SELECT COALESCE(MAX(take_number), 0) AS max_take FROM render_takes WHERE shot_id = ?')
    .get(shotId) as { max_take: number };
  const takeNumber = Number(countRow.max_take ?? 0) + 1;
  const takeId = `take_${crypto.randomUUID().slice(0, 10)}`;

  const takesDir = path.join(artifactsDir, 'takes', sanitizeSlug(episodeId));
  fs.mkdirSync(takesDir, { recursive: true });
  const stamp = Date.now();
  const destMp4 = path.join(
    takesDir,
    `${sanitizeSlug(shotCode)}_antigravity_v${takeNumber}_${stamp}.mp4`,
  );
  fs.copyFileSync(sourceMp4Path, destMp4);

  const metrics = await probeMedia(destMp4);
  const lastFramePath = path.join(
    takesDir,
    `${sanitizeSlug(shotCode)}_antigravity_v${takeNumber}_${stamp}_last_frame.png`,
  );
  await extractCleanLastFrame(destMp4, lastFramePath, metrics.durationSec || undefined);

  const videoUrl = toArtifactUrl(artifactsDir, destMp4);
  const lastFrameUrl = toArtifactUrl(artifactsDir, lastFramePath);
  const resTier = deriveShortSideResolutionTier(metrics.width, metrics.height);
  const now = new Date().toISOString();
  const status = approveImmediately ? 'approved' : 'generated';

  db.prepare(
    `INSERT INTO render_takes (
      id, shot_id, take_number, engine_track, model_id, resolution, duration_sec,
      file_path, last_frame_path, trim_start_sec, trim_end_sec, status,
      visible_watermark_risk, estimated_cost_usd, flow_credits_used, audit_report_json, created_at
    ) VALUES (?, ?, ?, 'antigravity_neon_xhigh', 'antigravity-neon-xhigh', ?, ?, ?, ?, 0, NULL, ?, 0, 0, 0, NULL, ?)`,
  ).run(
    takeId,
    shotId,
    takeNumber,
    resTier,
    metrics.durationSec,
    destMp4,
    lastFramePath,
    status,
    now,
  );

  if (approveImmediately) {
    db.prepare(
      "UPDATE shots SET selected_take_id = ?, status = 'approved' WHERE id = ?",
    ).run(takeId, shotId);
  } else {
    db.prepare("UPDATE shots SET status = 'rendered' WHERE id = ?").run(shotId);
  }

  sseHub?.publishBridge({
    type: 'take_ingested',
    shotId,
    takeId,
    payload: {
      episodeId,
      shotCode,
      engineTrack: 'antigravity_neon_xhigh',
      approved: approveImmediately,
    },
    timestamp: now,
  });
  sseHub?.publishBridge({
    type: 'queue_updated',
    shotId,
    payload: {
      reason: 'antigravity_ingest',
      episodeId,
    },
    timestamp: now,
  });

  return {
    shotId,
    shotCode,
    takeId,
    takeNumber,
    videoUrl,
    lastFrameUrl,
    durationSec: metrics.durationSec,
    width: metrics.width,
    height: metrics.height,
    approved: approveImmediately,
  };
}

export async function ingestAntigravityClipsForEpisode(
  db: DatabaseSync,
  episodeId: string,
  req: AntigravityIngestRequest,
  sseHub?: RunSseHub,
  overrideDataDir?: string,
): Promise<AntigravityIngestResponse> {
  const { shots } = loadEpisodeBundle(db, episodeId);
  const inboxDir = resolveAntigravityInboxDir(episodeId, optsOrUndef(overrideDataDir));
  const shotById = new Map(shots.map((s) => [String(s.id), s]));
  const shotByCode = new Map(shots.map((s) => [String(s.shot_code).toLowerCase(), s]));

  const queue: Array<{ shot: Record<string, unknown>; filePath: string; approve: boolean }> = [];
  const skippedFiles: string[] = [];

  if (req.shotFiles && req.shotFiles.length > 0) {
    for (const entry of req.shotFiles) {
      const shot =
        (entry.shotId ? shotById.get(entry.shotId) : undefined) ??
        (entry.shotCode ? shotByCode.get(entry.shotCode.trim().toLowerCase()) : undefined);
      if (!shot) {
        skippedFiles.push(`${entry.filePath} (no matching shot)`);
        continue;
      }
      const safePath = assertAllowedLocalFile(entry.filePath, overrideDataDir);
      queue.push({
        shot,
        filePath: safePath,
        approve: entry.approveImmediately ?? req.approveImmediately,
      });
    }
  } else if (req.scanInbox) {
    const files = fs.existsSync(inboxDir)
      ? fs
          .readdirSync(inboxDir)
          .filter((f) => /\.mp4$/i.test(f))
          .sort()
      : [];
    for (const fname of files) {
      const fullPath = assertSafePathWithin(inboxDir, path.join(inboxDir, fname));
      const lower = fname.toLowerCase();
      let matched: Record<string, unknown> | undefined;
      for (const [codeLower, s] of shotByCode.entries()) {
        const slugLower = sanitizeSlug(codeLower).toLowerCase();
        if (lower.startsWith(codeLower) || lower.startsWith(slugLower)) {
          matched = s;
          break;
        }
      }
      if (!matched) {
        skippedFiles.push(`${fname} (filename does not start with a shotCode like E01-SH01)`);
        continue;
      }
      queue.push({ shot: matched, filePath: fullPath, approve: req.approveImmediately });
    }
  }

  const items: AntigravityIngestItem[] = [];
  for (const job of queue) {
    const item = await ingestSingleAntigravityMp4(
      db,
      job.shot,
      episodeId,
      job.filePath,
      job.approve,
      sseHub,
      overrideDataDir,
    );
    items.push(item);
  }

  return {
    ok: true,
    episodeId,
    inboxDir,
    ingestedCount: items.length,
    skippedFiles,
    items,
    engineTrack: 'antigravity_neon_xhigh',
    modelId: 'antigravity-neon-xhigh',
    flowCreditsUsed: 0,
    estimatedCostUsd: 0,
  };
}

function optsOrUndef(v?: string): string | undefined {
  return v && v.trim() ? v : undefined;
}

export async function animateAntigravityScenesForEpisode(
  db: DatabaseSync,
  episodeId: string,
  req: AntigravityAnimateScenesRequest,
  sseHub?: RunSseHub,
  overrideDataDir?: string,
): Promise<AntigravityIngestResponse> {
  const { series, shots } = loadEpisodeBundle(db, episodeId);
  const inboxDir = resolveAntigravityInboxDir(episodeId, overrideDataDir);
  const aspectRatio = String(series.aspect_ratio ?? '16:9') as AspectRatio;

  const isPortrait = aspectRatio === '9:16';
  const width = req.resolutionTier === '1080p' ? (isPortrait ? 1080 : 1920) : isPortrait ? 720 : 1280;
  const height = req.resolutionTier === '1080p' ? (isPortrait ? 1920 : 1080) : isPortrait ? 1280 : 720;

  const shotById = new Map(shots.map((s) => [String(s.id), s]));
  const shotByCode = new Map(shots.map((s) => [String(s.shot_code).toLowerCase(), s]));

  const items: AntigravityIngestItem[] = [];
  const skippedFiles: string[] = [];

  for (const scene of req.scenes) {
    const shot =
      (scene.shotId ? shotById.get(scene.shotId) : undefined) ??
      (scene.shotCode ? shotByCode.get(scene.shotCode.trim().toLowerCase()) : undefined);
    if (!shot) {
      skippedFiles.push(`${scene.imagePath} (no matching shot)`);
      continue;
    }

    const safeImagePath = assertAllowedLocalFile(scene.imagePath, overrideDataDir);
    const shotCode = String(shot.shot_code);
    const durationSec = Math.max(2, Math.min(20, Number(scene.durationSec ?? shot.duration_sec ?? 6)));
    const cameraMovement = (scene.cameraMovement ?? String(shot.camera_movement ?? 'dolly_in')) as CameraMovement;
    const outMp4Path = path.join(inboxDir, `${sanitizeSlug(shotCode)}.mp4`);

    await animateKeyframeToMp4({
      imagePath: safeImagePath,
      outMp4Path,
      width,
      height,
      durationSec,
      fps: req.fps,
      cameraMovement,
      fxPreset: scene.fxPreset ?? 'none',
      addAmbientBed: req.addAmbientBed,
      shotIndex: Number(shot.shot_index ?? 0),
    });

    const ingested = await ingestSingleAntigravityMp4(
      db,
      shot,
      episodeId,
      outMp4Path,
      req.approveImmediately,
      sseHub,
      overrideDataDir,
    );
    items.push(ingested);
  }

  return {
    ok: true,
    episodeId,
    inboxDir,
    ingestedCount: items.length,
    skippedFiles,
    items,
    engineTrack: 'antigravity_neon_xhigh',
    modelId: 'antigravity-neon-xhigh',
    flowCreditsUsed: 0,
    estimatedCostUsd: 0,
  };
}
