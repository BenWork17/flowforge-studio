import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  AspectRatioSchema,
  AudioModeSchema,
  BibleAssetTypeSchema,
  CASE_BLUEPRINTS,
  CameraMovementSchema,
  CaseIdSchema,
  ShotOperationModeSchema,
  audioModeToCleanDirection,
  compileCleanFlowPrompt,
  findPromptJargonLeaks,
  sanitizeFlowPrompt,
  type AspectRatio,
  type AudioMode,
  type AutopilotCharacterDraft,
  type AutopilotCommitRequest,
  type AutopilotCommitResponse,
  type AutopilotExternalPromptRequest,
  type AutopilotExternalPromptResponse,
  type AutopilotGenerateImageRequest,
  type AutopilotGenerateImageResponse,
  type AutopilotParseImportRequest,
  type AutopilotPlanRequest,
  type AutopilotPlanResponse,
  type AutopilotRewriteShotRequest,
  type AutopilotRewriteShotResponse,
  type AutopilotShotDraft,
  type BibleAssetType,
  type CameraMovement,
  type CaseId,
  type EpisodeStateLedger,
  type NextEpisodeTuning,
  type Shot,
  type ShotOperationMode,
  type ShotPromptDna,
} from '@shared/index';
import { resolveDataPaths, withTransaction } from '../db/client';
import type { WorkflowRunner } from '../engine/runner';
import { globalSseHub, type RunSseHub } from '../engine/sse-hub';
import {
  assertSafePathWithin,
  sanitizeSlug,
  toArtifactUrl,
  toArtifactUrlIfWithin,
} from './ffmpeg-service';
import { DualGoogleAiAdapter, recordAiAssistLog } from './gemini-adapter';

// ============================================================================
// Internal Helpers & Genre Classification
// ============================================================================

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

type GenreKey =
  | 'romance_ceo_drama'
  | 'history_doc'
  | 'product_ugc'
  | 'scifi_action'
  | 'horror_mystery'
  | 'lifestyle_custom';

function detectGenre(req: AutopilotPlanRequest): GenreKey {
  const haystack = `${req.topic} ${req.mood ?? ''} ${req.customNotes ?? ''}`
    .normalize('NFC')
    .toLowerCase();

  if (
    req.caseId === 'C3' ||
    /(quảng cáo|review|sản phẩm|ugc|mỹ phẩm|skincare|serum|son môi|nước hoa|thời trang|đồng hồ|tai nghe|giày|trà sữa|nước uống|bán hàng|ưu đãi|chốt đơn)/i.test(
      haystack,
    )
  ) {
    return 'product_ugc';
  }
  if (
    /(tổng tài|tình cảm|drama|tiểu thư|ngôn tình|hợp đồng hôn nhân|chủ tịch|thư ký|trà xanh|hào môn|vợ cũ|bạch nguyệt quang|trả thù tình|tình yêu|ceo|romance)/i.test(
      haystack,
    )
  ) {
    return 'romance_ceo_drama';
  }
  if (
    /(lịch sử|tài liệu|sử việt|triều đại|chiến trận|vua |hoàng đế|bạch đằng|nhà trần|nhà lý|cổ đại|khám phá|khoa học|documentary|history|bí ẩn cổ)/i.test(
      haystack,
    )
  ) {
    return 'history_doc';
  }
  if (
    /(sci-fi|scifi|tương lai|robot|vũ trụ|hành tinh|siêu anh hùng|hành động|điệp viên|chiến binh|dị năng|trailer|cyber|mecha|action)/i.test(
      haystack,
    )
  ) {
    return 'scifi_action';
  }
  if (
    /(kinh dị|trinh thám|bí ẩn|vụ án|ám ảnh|ngôi nhà hoang|rùng rợn|tâm linh|thám tử|mất tích|bóng ma|horror|mystery|thriller)/i.test(
      haystack,
    )
  ) {
    return 'horror_mystery';
  }
  return 'lifestyle_custom';
}

function clampThumbnailWords(text: string, fallback = 'BÍ MẬT ĐÊM MƯA'): string {
  const clean = text.replace(/[^\p{L}\p{N}\s?!-]/gu, ' ').replace(/\s+/g, ' ').trim();
  const words = clean.split(' ').filter(Boolean);
  if (words.length === 0) return fallback;
  return words.slice(0, 4).join(' ').toUpperCase();
}

function clampHookWords(text: string, maxWords = 12): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const words = clean.split(' ').filter(Boolean);
  if (words.length <= maxWords) return clean;
  const trimmed = words.slice(0, maxWords).join(' ').replace(/[,;:-]+$/, '');
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}!`;
}

function cleanTopicLabel(topic: string): string {
  return topic.trim().replace(/\s+/g, ' ').slice(0, 90);
}

function distributeShotDurations(totalDurationSec: number, shotCount: number): number[] {
  const count = Math.max(3, Math.min(60, shotCount));
  const rawPerShot = totalDurationSec / count;
  const base = Math.max(4, Math.min(12, Math.round(rawPerShot)));
  return Array.from({ length: count }, (_, idx) => {
    if (idx === 0) return Math.max(4, Math.min(6, base));
    return base;
  });
}

function normalizeCamera(val: unknown, fallback: CameraMovement = 'dolly_in'): CameraMovement {
  if (typeof val === 'string') {
    const trimmed = val.trim().toLowerCase();
    if (trimmed === 'static_lock') return 'static';
    const parsed = CameraMovementSchema.safeParse(trimmed);
    if (parsed.success) return parsed.data;
    if (trimmed.includes('dolly') && trimmed.includes('out')) return 'dolly_out';
    if (trimmed.includes('dolly')) return 'dolly_in';
    if (trimmed.includes('pan') && trimmed.includes('left')) return 'pan_left';
    if (trimmed.includes('pan')) return 'pan_right';
    if (trimmed.includes('tilt') && trimmed.includes('up')) return 'tilt_up';
    if (trimmed.includes('tilt')) return 'tilt_down';
    if (trimmed.includes('orbit')) return 'orbit_slow';
    if (trimmed.includes('handheld')) return 'handheld_micro';
    if (trimmed.includes('zoom') && trimmed.includes('out')) return 'zoom_out';
    if (trimmed.includes('zoom')) return 'zoom_in';
    if (trimmed.includes('static') || trimmed.includes('tripod')) return 'static';
  }
  return fallback;
}

function normalizeFlowMode(
  val: unknown,
  refCount: number,
  caseId: CaseId,
): ShotOperationMode {
  if (typeof val === 'string') {
    const trimmed = val.trim().toLowerCase();
    const parsed = ShotOperationModeSchema.safeParse(trimmed);
    if (parsed.success) {
      // Prevent Veo mutual exclusion (referenceImages + first_last_frame)
      if (parsed.data === 'first_last_frame' && refCount > 0) {
        return 'ingredients_to_video';
      }
      return parsed.data;
    }
    if (trimmed.includes('ingredient')) return 'ingredients_to_video';
    if (trimmed.includes('frame')) return refCount > 0 ? 'ingredients_to_video' : 'first_last_frame';
    if (trimmed.includes('extend')) return 'extend_video';
    if (trimmed.includes('camera')) return 'flow_camera_controls';
    if (trimmed.includes('text')) return 'text_to_video';
  }
  if (caseId === 'C6' && refCount === 0) return 'first_last_frame';
  return refCount > 0 ? 'ingredients_to_video' : 'text_to_video';
}

function normalizeAssetType(val: unknown): BibleAssetType {
  if (typeof val === 'string') {
    const parsed = BibleAssetTypeSchema.safeParse(val.trim().toLowerCase());
    if (parsed.success) return parsed.data;
  }
  return 'character';
}

function normalizeAudioMode(val: unknown, fallback: AudioMode): AudioMode {
  if (typeof val === 'string') {
    const parsed = AudioModeSchema.safeParse(val.trim().toLowerCase());
    if (parsed.success) return parsed.data;
  }
  return fallback;
}

function normalizeAspectRatio(val: unknown, fallback: AspectRatio): AspectRatio {
  if (typeof val === 'string') {
    const parsed = AspectRatioSchema.safeParse(val.trim());
    if (parsed.success) return parsed.data;
  }
  return fallback;
}

function normalizeCaseId(val: unknown, fallback: CaseId): CaseId {
  if (typeof val === 'string') {
    const parsed = CaseIdSchema.safeParse(val.trim().toUpperCase());
    if (parsed.success) return parsed.data;
  }
  return fallback;
}

interface ExistingSeriesContext {
  channelId: string;
  channelName: string;
  seriesId: string;
  seriesTitle: string;
  seriesPremise: string;
  bibleId: string | null;
  styleToken: string;
  lightingLock: string;
  negativePromptGlobal: string;
  aspectRatio: AspectRatio;
  audioMode: AudioMode;
  caseId: CaseId;
  nextEpisodeNumber: number;
  prevEpisodeTitle: string | null;
  prevCliffhanger: string;
  inheritedStateIn: EpisodeStateLedger;
  nextEpisodeTuning: NextEpisodeTuning | null;
  existingCharacters: AutopilotCharacterDraft[];
}

function loadExistingSeriesContext(
  db: DatabaseSync,
  seriesId: string,
  overrideDataDir?: string,
): ExistingSeriesContext | null {
  const series = db.prepare('SELECT * FROM series WHERE id = ?').get(seriesId) as
    | Record<string, unknown>
    | undefined;
  if (!series) return null;

  const channelId = String(series.channel_id);
  const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId) as
    | Record<string, unknown>
    | undefined;

  const bibleId = series.bible_id
    ? String(series.bible_id)
    : ((
        db
          .prepare('SELECT id FROM visual_bibles WHERE channel_id = ? ORDER BY created_at ASC LIMIT 1')
          .get(channelId) as { id?: string } | undefined
      )?.id ?? null);

  const bible = bibleId
    ? (db.prepare('SELECT * FROM visual_bibles WHERE id = ?').get(bibleId) as
        | Record<string, unknown>
        | undefined)
    : undefined;

  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const assetRows = bibleId
    ? (db
        .prepare(
          `SELECT * FROM bible_assets
           WHERE bible_id = ? AND asset_type NOT IN ('sliced_tile', 'contact_sheet')
           ORDER BY CASE WHEN file_path != '' THEN 0 ELSE 1 END, created_at ASC
           LIMIT 8`,
        )
        .all(bibleId) as Array<Record<string, unknown>>)
    : [];

  const existingCharacters: AutopilotCharacterDraft[] = assetRows.map((a, idx) => {
    const meta = safeJson<{ wardrobeLock?: string }>(a.lock_metadata_json, {});
    const fp = String(a.file_path ?? '');
    const previewUrl =
      String(a.preview_url ?? '') || (toArtifactUrlIfWithin(artifactsDir, fp) ?? '');
    const cleanToken = sanitizeFlowPrompt(String(a.prompt_token ?? ''));
    return {
      tempKey: `existing_${idx + 1}_${sanitizeSlug(String(a.name), 'asset').toLowerCase().slice(0, 16)}`,
      existingAssetId: String(a.id),
      name: String(a.name),
      assetType: normalizeAssetType(a.asset_type),
      roleTag: String(a.role_tag ?? 'CAST'),
      promptToken: cleanToken || String(a.name),
      imagePrompt:
        cleanToken ||
        `Cinematic character reference portrait of ${String(a.name)}, crisp studio detail, neutral background, 35mm film realism.`,
      wardrobeLock: meta.wardrobeLock,
      tempImageUrl: previewUrl || undefined,
      tempImagePath: fp || undefined,
    };
  });

  const latestEp = db
    .prepare(
      'SELECT * FROM episodes WHERE series_id = ? ORDER BY episode_number DESC LIMIT 1',
    )
    .get(seriesId) as Record<string, unknown> | undefined;

  const prevEpNum = latestEp ? Number(latestEp.episode_number) : 0;
  const fallbackLedger: EpisodeStateLedger = {
    episodeNumber: prevEpNum,
    worldStateSummary: String(series.premise ?? `Bắt đầu từ mạch truyện ${String(series.title)}`),
    characters: existingCharacters
      .filter((c) => c.assetType === 'character')
      .map((c) => ({
        name: c.name,
        location: 'Bối cảnh chính',
        wardrobe: c.wardrobeLock ?? 'Trang phục tiêu chuẩn',
        physicalCondition: 'Ổn định',
        emotionalArc: 'Căng thẳng tăng dần',
        propsHeld: [],
      })),
    activePlotThreads: [],
    continuityFacts: [],
    cliffhangerHook: '',
  };

  const inheritedStateIn = latestEp?.state_out_json
    ? safeJson<EpisodeStateLedger>(latestEp.state_out_json, fallbackLedger)
    : latestEp?.state_in_json
      ? safeJson<EpisodeStateLedger>(latestEp.state_in_json, fallbackLedger)
      : fallbackLedger;

  // Resolve Episode N's Closing Hero Frame (`finalFramePath`) from stateOut OR last shot's clean `last_frame.png`
  let resolvedFinalFramePath: string | null =
    inheritedStateIn.finalFramePath && fs.existsSync(inheritedStateIn.finalFramePath)
      ? inheritedStateIn.finalFramePath
      : null;

  if (!resolvedFinalFramePath && latestEp?.id) {
    const latestShots = db
      .prepare('SELECT id, selected_take_id FROM shots WHERE episode_id = ? ORDER BY shot_index DESC')
      .all(String(latestEp.id)) as Array<{ id: string; selected_take_id: string | null }>;
    for (const sh of latestShots) {
      const takeRow = sh.selected_take_id
        ? (db
            .prepare("SELECT last_frame_path FROM render_takes WHERE id = ? AND status != 'rejected'")
            .get(sh.selected_take_id) as { last_frame_path?: string | null } | undefined)
        : (db
            .prepare(
              `SELECT last_frame_path FROM render_takes
               WHERE shot_id = ? AND status != 'rejected'
               ORDER BY CASE WHEN status = 'approved' THEN 0 ELSE 1 END, take_number DESC
               LIMIT 1`,
            )
            .get(sh.id) as { last_frame_path?: string | null } | undefined);
      if (takeRow?.last_frame_path && fs.existsSync(takeRow.last_frame_path)) {
        resolvedFinalFramePath = takeRow.last_frame_path;
        break;
      }
    }
  }

  const enrichedStateIn: EpisodeStateLedger = {
    ...inheritedStateIn,
    finalFramePath: resolvedFinalFramePath,
    finalFrameUrl: toArtifactUrlIfWithin(artifactsDir, resolvedFinalFramePath),
  };

  const nextEpisodeTuning = safeJson<NextEpisodeTuning | null>(
    series.next_episode_tuning_json,
    null,
  );

  return {
    channelId,
    channelName: String(channel?.name ?? 'Kênh Phim AI'),
    seriesId,
    seriesTitle: String(series.title),
    seriesPremise: String(series.premise ?? ''),
    bibleId,
    styleToken: sanitizeFlowPrompt(
      String(bible?.style_token ?? '35mm cinematic realism, cohesive color grading'),
    ),
    lightingLock: sanitizeFlowPrompt(
      String(bible?.lighting_lock ?? 'Balanced dramatic key light with soft practical shadows'),
    ),
    negativePromptGlobal: String(
      bible?.negative_prompt_global ?? 'watermark, blurry, distorted text, morphing limbs',
    ),
    aspectRatio: normalizeAspectRatio(series.aspect_ratio, '9:16'),
    audioMode: normalizeAudioMode(series.audio_mode, 'voiceover_first'),
    caseId: normalizeCaseId(series.default_case_id, 'C2'),
    nextEpisodeNumber: prevEpNum + 1,
    prevEpisodeTitle: latestEp ? String(latestEp.title) : null,
    prevCliffhanger: enrichedStateIn.cliffhangerHook || '',
    inheritedStateIn: enrichedStateIn,
    nextEpisodeTuning,
    existingCharacters,
  };
}

// ============================================================================
// Smart Offline Synthesizer (Zero-Contamination, Genre & Topic Aware)
// ============================================================================

interface OfflineGenreBlueprint {
  channelName: string;
  seriesTitle: string;
  episodeTitle: string;
  styleToken: string;
  lightingLock: string;
  negativePromptGlobal: string;
  hookText: string;
  thumbnailText: string;
  cliffhangerHook: string;
  characters: AutopilotCharacterDraft[];
  beatTemplates: Array<{
    title: string;
    vietnameseNarration: string;
    subject: string;
    action: string;
    environment: string;
    cameraMovement: CameraMovement;
    lighting: string;
    refIndices: number[];
    productLocked?: boolean;
  }>;
  worldStateSummary: string;
  continuityFacts: string[];
  plotThreadSummary: string;
}

function buildGenreOfflineBlueprint(
  req: AutopilotPlanRequest,
  existing: ExistingSeriesContext | null,
): OfflineGenreBlueprint {
  const genre = detectGenre(req);
  const topicClean = cleanTopicLabel(req.topic);
  const isNextEp = req.mode === 'next_episode' && existing !== null;
  const epNum = existing ? existing.nextEpisodeNumber : 1;
  const moodHint = req.mood?.trim() || 'kịch tính, giàu cảm xúc điện ảnh';
  const prevHookContext = existing?.prevCliffhanger?.trim();
  const tuningNote = existing?.nextEpisodeTuning?.hookPacingAdjustment;

  if (genre === 'romance_ceo_drama') {
    const characters: AutopilotCharacterDraft[] =
      isNextEp && existing.existingCharacters.length > 0
        ? existing.existingCharacters
        : [
            {
              tempKey: 'char_ceo',
              name: 'Trần Minh Quân',
              assetType: 'character',
              roleTag: 'TỔNG TÀI · NAM CHÍNH',
              promptToken:
                'Handsome Vietnamese male CEO in his early 30s, sharp jawline, composed intense gaze, tailored charcoal wool suit over crisp black shirt, silver mechanical watch',
              imagePrompt:
                'Photorealistic 35mm film portrait of a handsome Vietnamese male CEO in his early 30s with sharp jawline and calm intense gaze, wearing a tailored charcoal suit over a black silk shirt, subtle luxury watch, warm penthouse bokeh background, crisp natural skin texture, shallow depth of field.',
              wardrobeLock: 'Vest đen than may đo, sơ mi đen, đồng hồ cơ bạc tối giản',
            },
            {
              tempKey: 'char_lead_f',
              name: 'Nguyễn Hạ Vy',
              assetType: 'character',
              roleTag: 'NỮ CHÍNH',
              promptToken:
                'Graceful Vietnamese woman in her mid-20s, expressive dark eyes, long sleek black hair, ivory silk blouse and tailored beige trench coat, understated silver ring',
              imagePrompt:
                'Photorealistic 35mm cinema portrait of a graceful Vietnamese woman in her mid-20s with expressive determined eyes and sleek dark hair, wearing an ivory silk blouse under a tailored beige coat, warm golden practical light and soft rain reflections on glass behind her, natural skin detail.',
              wardrobeLock: 'Sơ mi lụa trắng kem, áo khoác trench be thanh lịch, nhẫn bạc mảnh',
            },
            {
              tempKey: 'char_rival',
              name: 'Lê Bảo Trâm',
              assetType: 'character',
              roleTag: 'TIỂU THƯ ĐỐI THỦ',
              promptToken:
                'Glamorous Vietnamese heiress in her late 20s, confident calculating smirk, sleek wave hairstyle, burgundy satin evening dress with pearl drop earrings',
              imagePrompt:
                'Photorealistic 35mm cinema portrait of a poised Vietnamese heiress in her late 20s with a subtle calculating gaze, burgundy satin evening dress and pearl earrings, luxury chandelier hallway softly out of focus behind her, rich film contrast.',
              wardrobeLock: 'Đầm satin đỏ rượu vang, hoa tai ngọc trai dài',
            },
            {
              tempKey: 'loc_penthouse',
              name: 'Phòng Họp Penthouse & Sảnh Đêm Mưa',
              assetType: 'location',
              roleTag: 'BỐI CẢNH CHÍNH',
              promptToken:
                'Luxury modern glass penthouse office overlooking a rain-streaked Ho Chi Minh City skyline at night, polished dark marble floor, warm amber desk lamp contrasting cool blue twilight rain',
              imagePrompt:
                'Wide architectural 35mm film still of a luxury modern glass penthouse office overlooking a rain-streaked Asian city skyline at night, dark marble table with crystal glass, warm amber accent lamps against cool rainy window reflections, moody upscale cinema aesthetic.',
            },
          ];

    const leadM = characters[0]?.name ?? 'Trần Minh Quân';
    const leadF = characters[1]?.name ?? 'Nguyễn Hạ Vy';
    const rival = characters[2]?.name ?? 'Lê Bảo Trâm';

    return {
      channelName: existing?.channelName ?? 'Drama Ngôn Tình Điện Ảnh',
      seriesTitle: existing?.seriesTitle ?? (topicClean.length > 4 ? topicClean : 'Hợp Đồng Đêm Mưa Với Tổng Tài'),
      episodeTitle: isNextEp
        ? `Tập ${epNum}: Sự Thật Sau Bản Hợp Đồng`
        : `Tập 1: Đêm Mưa Ký Bản Hợp Đồng Định Mệnh`,
      styleToken:
        existing?.styleToken ||
        '35mm prestige Asian cinema drama, rich natural skin tones, crisp shallow depth of field, high-contrast emotional framing',
      lightingLock:
        existing?.lightingLock ||
        'Warm amber penthouse practical lamps contrasted against cool rain-streaked twilight glass',
      negativePromptGlobal:
        existing?.negativePromptGlobal ||
        'watermark, blurry, extra fingers, distorted face, cartoon look, text artifacts',
      hookText: isNextEp
        ? clampHookWords(
            prevHookContext
              ? `Ngay sau đêm mưa: ${leadM} lật mở bí mật năm năm trước.`
              : `Tập ${epNum} mở màn: phong bì mật rơi ngay giữa sảnh tiệc.`,
            11,
          )
        : clampHookWords('Giây đặt bút ký hợp đồng, tổng tài khựng lại thấy chiếc nhẫn.', 12),
      thumbnailText: isNextEp ? clampThumbnailWords(`BÍ MẬT TẬP ${epNum}`) : 'CHIẾC NHẪN ĐỊNH MỆNH',
      cliffhangerHook: isNextEp
        ? `${leadF} phát hiện chữ ký thật trên bản thỏa thuận cổ phần bị đánh tráo ngay trước giờ họp hội đồng.`
        : `${leadM} kéo cửa xe giữ tay ${leadF} giữa cơn mưa và gọi đúng tên cô của năm năm trước.`,
      characters,
      beatTemplates: [
        {
          title: isNextEp ? 'Nối nhịp cao trào từ tập trước' : 'Cú chạm mở màn 3 giây đầu',
          vietnameseNarration: isNextEp
            ? `Ngay sau biến cố tập trước, ${leadM} bước vào đại sảnh ánh đèn vàng, ánh mắt khóa chặt phong bì hồ sơ vừa được đặt lên bàn.`
            : `Giây ${leadF} đặt bút ký bản hợp đồng hôn nhân, ${leadM} bỗng sững người khi ánh đèn lướt qua chiếc nhẫn bạc trên tay cô.`,
          subject: `${characters[0]?.promptToken ?? leadM} and ${characters[1]?.promptToken ?? leadF}`,
          action: isNextEp
            ? 'pausing sharply beside a dark marble conference table as rain streaks down tall glass windows, exchanging a charged silent glance over a sealed cream envelope'
            : 'freezing mid-signature over an ivory contract folder as warm lamp light catches a delicate silver ring on her finger',
          environment:
            'luxury high-rise glass penthouse office overlooking a rain-streaked Asian skyline at night',
          cameraMovement: 'dolly_in',
          lighting: 'warm amber desk lamp key light against cool blue rain reflections on floor-to-ceiling glass',
          refIndices: [0, 1, 3],
        },
        {
          title: 'Xung đột ngầm & Ánh nhìn đối đầu',
          vietnameseNarration: `Không một lời giải thích, ${leadM} đẩy ngược tập hồ sơ về phía trước trong khi ${leadF} giữ ánh nhìn bình tĩnh nhưng bàn tay khẽ siết chặt.`,
          subject: `${characters[0]?.promptToken ?? leadM}`,
          action:
            'sliding a sleek black fountain pen and contract folder across the dark marble desk with restrained tension, eyes narrowing slightly in quiet disbelief',
          environment: 'sleek executive office with soft city bokeh glowing behind rain-speckled glass',
          cameraMovement: 'pan_right',
          lighting: 'sculpted side key light carving sharp shadows across tailored charcoal wool',
          refIndices: [0, 3],
        },
        {
          title: 'Phản ứng nội tâm nữ chính',
          vietnameseNarration: `${leadF} hít nhẹ một hơi, giấu kín nỗi tổn thương sau gương mặt điềm tĩnh bởi cô chỉ còn duy nhất một đêm để cứu công ty gia đình.`,
          subject: `${characters[1]?.promptToken ?? leadF}`,
          action:
            'lifting her chin with quiet resolve, subtle glistening emotion in her dark eyes while her fingertips gently cover the silver ring on her left hand',
          environment: 'warmly lit luxury office corner with blurred amber chandeliers in the background',
          cameraMovement: 'zoom_in',
          lighting: 'soft golden rim light outlining sleek black hair and luminous natural skin',
          refIndices: [1],
        },
        {
          title: 'Nhân vật thứ ba châm ngòi drama',
          vietnameseNarration: `Cánh cửa gỗ bất ngờ bật mở: ${rival} bước vào trong chiếc đầm đỏ rượu vang cùng nụ cười sắc lạnh, đặt tấm ảnh cũ lên bàn họp.`,
          subject: `${characters[2]?.promptToken ?? rival}`,
          action:
            'entering smoothly through tall mahogany doors in a burgundy satin gown, placing an old glossy photograph face-up on the polished marble table with a cool knowing smile',
          environment: 'grand executive foyer transitioning into the glass penthouse suite',
          cameraMovement: 'orbit_slow',
          lighting: 'dramatic overhead chandelier highlights and deep moody hallway contrast',
          refIndices: [2, 3],
        },
        {
          title: 'Bước ngoặt cảm xúc giữa hành lang mưa',
          vietnameseNarration: `Gió mưa tạt lạnh ngoài ban công kính, ${leadF} quay lưng bước đi thì cổ tay bỗng bị giữ lại trong nhịp thở gấp gáp của ${leadM}.`,
          subject: `${characters[0]?.promptToken ?? leadM} and ${characters[1]?.promptToken ?? leadF}`,
          action:
            'standing close under a glass-canopy terrace as rain pours outside, him gently catching her wrist to stop her departure while city lights shimmer across wet stone',
          environment: 'rain-slicked luxury rooftop terrace with blurred metropolitan towers at night',
          cameraMovement: 'handheld_micro',
          lighting: 'cool moonlight rain backlit by warm interior amber glow from sliding glass doors',
          refIndices: [0, 1],
        },
        {
          title: 'Cú chốt Cliffhanger giữ chân tập sau',
          vietnameseNarration: `Cận cảnh chiếc điện thoại rung lên dòng tin nhắn ẩn danh khiến sắc mặt ${leadM} lập tức đổi khác: bí mật năm năm trước vừa bị khơi lại.`,
          subject: `${characters[0]?.promptToken ?? leadM}`,
          action:
            'glancing down at a glowing smartphone screen reflecting in his dark eyes, his composed expression shifting into sudden alarm as rain streaks heavily behind him',
          environment: 'dimly lit penthouse window alcove overlooking the nocturnal city',
          cameraMovement: 'dolly_in',
          lighting: 'cool phone screen glow balancing warm golden rim light and dark rain shadows',
          refIndices: [0],
        },
        {
          title: 'Phản ứng bàng hoàng từ xa',
          vietnameseNarration: `Ở phía cuối hành lang, ${rival} lặng lẽ cất điện thoại vào ví cầm tay, ánh mắt đầy toan tính dõi theo bóng dáng hai người.`,
          subject: `${characters[2]?.promptToken ?? rival}`,
          action:
            'tucking a metallic clutch under her arm in the shadowy marble corridor, watching silently from afar as elevator doors slowly close',
          environment: 'long luxury hotel-style marble corridor with warm sconce lamps',
          cameraMovement: 'dolly_out',
          lighting: 'low-key architectural wall sconces casting dramatic elongated shadows',
          refIndices: [2],
        },
        {
          title: 'Khung hình kết ám ảnh',
          vietnameseNarration: `Mưa đêm phủ mờ ô cửa kính lớn, chỉ còn chiếc nhẫn bạc nằm lặng lẽ cạnh bản hợp đồng đã ký mở màn cho cuộc đấu mới.`,
          subject: 'A delicate silver ring resting beside a signed cream contract and a black fountain pen',
          action:
            'catching subtle shifting reflections of golden lamps and falling raindrops outside the panoramic window',
          environment: 'polished black marble conference table inside the quiet penthouse',
          cameraMovement: 'tilt_up',
          lighting: 'intimate macro tungsten spotlight with soft rain-blurred city bokeh',
          refIndices: [3],
        },
      ],
      worldStateSummary: isNextEp
        ? `Tập ${epNum} đẩy mâu thuẫn giữa ${leadM}, ${leadF} và ${rival} lên đỉnh điểm quanh bí mật năm năm trước.`
        : `${leadF} và ${leadM} vừa đặt bút ký bản hợp đồng đêm mưa, kích hoạt cuộc đối đầu trực diện với ${rival}.`,
      continuityFacts: [
        `${leadF} vẫn đeo chiếc nhẫn bạc mảnh — kỷ vật nối trực tiếp với quá khứ năm năm trước.`,
        `${rival} đang nắm giữ tấm ảnh chứng cứ khiến thỏa thuận hôn nhân có nguy cơ vỡ lở.`,
        ...(tuningNote ? [`Tuning từ Post-Mortem: ${tuningNote}`] : []),
      ],
      plotThreadSummary: isNextEp
        ? `Giải mã tấm ảnh và danh tính người đứng sau tin nhắn ẩn danh ở tập ${epNum}.`
        : 'Bản hợp đồng hôn nhân đêm mưa và bí mật chiếc nhẫn bạc năm năm trước.',
    };
  }

  if (genre === 'history_doc') {
    const characters: AutopilotCharacterDraft[] =
      isNextEp && existing.existingCharacters.length > 0
        ? existing.existingCharacters
        : [
            {
              tempKey: 'char_commander',
              name: 'Vị Tướng Lĩnh & Quân Sĩ Cổ',
              assetType: 'character',
              roleTag: 'NHÂN VẬT LỊCH SỬ',
              promptToken:
                'Stoic Vietnamese historical commander in authentic dark bronze lamellar armor and deep crimson cloak, weathered dignified features, gripping an ancient wooden map scroll',
              imagePrompt:
                'Photorealistic 35mm historical cinema portrait of a dignified Vietnamese historical commander wearing dark bronze lamellar armor and weathered crimson cloak, mist rising over a river behind him at dawn, authentic historical textures, natural film grain.',
              wardrobeLock: 'Giáp đồng cổ màu trầm, áo choàng đỏ sẫm bám sương sớm',
            },
            {
              tempKey: 'loc_historic',
              name: 'Bối Cảnh Sử Thi Sông Nước & Thành Cổ',
              assetType: 'location',
              roleTag: 'BỐI CẢNH LỊCH SỬ',
              promptToken:
                'Sweeping ancient Vietnamese river delta and mossy stone citadel shrouded in misty dawn fog, wooden war vessels anchored quietly along reed banks',
              imagePrompt:
                'Wide 35mm epic historical cinema establishing still of an ancient Vietnamese river delta and mossy citadel enveloped in cool golden dawn mist, wooden war junks emerging through fog, painterly natural light, rich atmospheric depth.',
            },
            {
              tempKey: 'prop_relic',
              name: 'Bản Đồ Cổ & Hiện Vật Lịch Sử',
              assetType: 'prop',
              roleTag: 'ĐẠO CỤ CHỦ ĐẠO',
              promptToken:
                'Hand-drawn ancient ink map on aged mulberry paper with carved wooden markers and flickering oil lamp light',
              imagePrompt:
                'Macro 35mm cinema still of an authentic hand-drawn ancient Vietnamese ink map spread over weathered timber table, wooden tactical markers and warm oil lamp glow, rich parchment texture, shallow depth of field.',
            },
          ];

    return {
      channelName: existing?.channelName ?? 'Hồ Sơ Lịch Sử Điện Ảnh',
      seriesTitle: existing?.seriesTitle ?? topicClean,
      episodeTitle: isNextEp
        ? `Tập ${epNum}: Bước Ngoặt Quyết Định Của ${topicClean}`
        : `Tập 1: Giải Mã ${topicClean}`,
      styleToken:
        existing?.styleToken ||
        '35mm epic historical documentary cinema, painterly natural atmospheric lighting, authentic weathered textures, filmic grain',
      lightingLock:
        existing?.lightingLock ||
        'Cool misty blue-grey dawn breaking into warm golden amber sunlight across water and stone',
      negativePromptGlobal:
        existing?.negativePromptGlobal ||
        'modern buildings, neon lights, plastic armor, watermark, blurry text, anachronistic objects',
      hookText: clampHookWords(
        `Chỉ một tính toán táo bạo trong ${topicClean} đã xoay chuyển cả lịch sử.`,
        12,
      ),
      thumbnailText: clampThumbnailWords(topicClean, 'BÍ MẬT LỊCH SỬ'),
      cliffhangerHook: `Nhưng chi tiết ít sách chép nhất về ${topicClean} vẫn còn nằm ở bước chuyển sang tập ${epNum + 1}.`,
      characters,
      beatTemplates: [
        {
          title: 'Mở màn không gian lịch sử hùng tráng',
          vietnameseNarration: `Sương sớm phủ kín mặt nước tĩnh lặng — ít ai ngờ chỉ vài giờ nữa, ${topicClean} sẽ trở thành bước ngoặt làm rung chuyển cả thời đại.`,
          subject: `${characters[1]?.promptToken ?? 'Ancient Vietnamese river valley at dawn'}`,
          action:
            'emerging gradually through drifting silver river mist as the first golden sunbeams pierce low clouds over distant timber ships',
          environment: 'expansive ancient river estuary lined with misty mountains and reed marshes',
          cameraMovement: 'dolly_in',
          lighting: 'soft silver dawn mist illuminated by emerging golden rim rays on rippling water',
          refIndices: [1],
        },
        {
          title: 'Bản đồ chiến lược & Dữ kiện cốt lõi',
          vietnameseNarration: `Dưới ánh đèn dầu leo lét trong doanh trại, từng ký hiệu thủy triều và địa hình được tính toán chính xác tới từng canh giờ.`,
          subject: `${characters[2]?.promptToken ?? 'Aged ink tactical map on mulberry paper'}`,
          action:
            'illuminated by a flickering bronze oil lamp as a weathered hand places carved wooden tactical markers along the inked river bend',
          environment: 'timber-framed ancient command tent with hanging silk banners softly swaying',
          cameraMovement: 'tilt_down',
          lighting: 'warm flickering candlelit tungsten casting deep dramatic textures over aged paper',
          refIndices: [2],
        },
        {
          title: 'Chân dung người cầm quân trước giờ G',
          vietnameseNarration: `Trước lực lượng áp đảo gấp nhiều lần, người chỉ huy không chọn đối đầu trực diện mà đặt cược toàn bộ vào quy luật tự nhiên.`,
          subject: `${characters[0]?.promptToken ?? 'Historical Vietnamese commander in bronze armor'}`,
          action:
            'gazing steadily across the misty horizon from a wooden watchtower, dark crimson cloak fluttering gently in the morning wind',
          environment: 'weathered timber riverside rampart overlooking foggy waters',
          cameraMovement: 'orbit_slow',
          lighting: 'crisp directional morning side light highlighting weathered bronze armor and determined eyes',
          refIndices: [0, 1],
        },
        {
          title: 'Chuyển biến quyết định trên thực địa',
          vietnameseNarration: `Khi con nước bắt đầu đổi dòng, toàn bộ thế trận lập tức khép chặt trong nhịp trống lệnh dồn dập vang vọng khắp đôi bờ.`,
          subject: 'Row of traditional wooden war vessels advancing steadily through parting morning fog',
          action:
            'gliding forward in synchronized formation as oars slice cleanly through shimmering amber-lit water and mist curls around dark prows',
          environment: 'wide historical river channel framed by steep misty limestone cliffs',
          cameraMovement: 'pan_right',
          lighting: 'dramatic golden sunshafts cutting diagonally through heavy atmospheric haze',
          refIndices: [1],
        },
        {
          title: 'Dư âm lịch sử & Dẫn sang tập tiếp theo',
          vietnameseNarration: `Chiến thắng không chỉ khép lại một biến cố lớn của ${topicClean}, mà còn mở ra câu hỏi lịch sử vẫn khiến giới nghiên cứu tranh luận đến hôm nay.`,
          subject: 'Weathered ancient stone stele and fluttering silk pennants bathed in late afternoon light',
          action:
            'standing timelessly beside calm rippling waters as warm dusk light fades into serene amber reflections',
          environment: 'historic riverside monument surrounded by tall reeds and drifting mist',
          cameraMovement: 'dolly_out',
          lighting: 'warm golden hour backlight with rich atmospheric depth',
          refIndices: [1, 2],
        },
      ],
      worldStateSummary: `Tập ${epNum} hoàn tất phân tích bối cảnh, chiến lược và bước ngoặt chính của ${topicClean}.`,
      continuityFacts: [
        `Tông hình ảnh khóa chuẩn tài liệu điện ảnh 35mm cho series ${topicClean}.`,
        'Mạch kể Audio-First ưu tiên B-Roll sử thi không mấp máy môi.',
      ],
      plotThreadSummary: `Hồ sơ chuyên sâu tiếp theo mở rộng từ ${topicClean}.`,
    };
  }

  if (genre === 'product_ugc') {
    const productTitle = topicClean.replace(/^(quảng cáo|review|ugc)\s*/i, '').trim() || 'Sản Phẩm Chủ Lực';
    const characters: AutopilotCharacterDraft[] =
      isNextEp && existing.existingCharacters.length > 0
        ? existing.existingCharacters
        : [
            {
              tempKey: 'prod_hero',
              name: productTitle,
              assetType: 'product_plate',
              roleTag: 'SẢN PHẨM KHÓA BAO BÌ',
              promptToken: `Studio commercial hero packshot of ${productTitle}, crisp clean silhouette, subtle natural reflections on studio tabletop`,
              imagePrompt: `Ultra-clean commercial tabletop photography of ${productTitle} standing centered on a minimalist warm stone pedestal, crisp softbox rim lighting, subtle morning window shadow, photorealistic editorial luxury aesthetic, 85mm macro lens.`,
            },
            {
              tempKey: 'char_presenter',
              name: 'Người Dẫn Review Tự Nhiên',
              assetType: 'character',
              roleTag: 'HOST DEMO SẢN PHẨM',
              promptToken:
                'Friendly modern Vietnamese creator in late 20s wearing smart casual cream linen shirt, warm natural smile, clean daylight studio desk',
              imagePrompt:
                'Photorealistic portrait of a friendly modern Vietnamese lifestyle creator in their late 20s wearing a crisp cream linen shirt, bright airy sunlit studio workspace background, natural soft daylight, authentic editorial look.',
              wardrobeLock: 'Sơ mi linen màu kem sáng tối giản, phong cách hiện đại gọn gàng',
            },
            {
              tempKey: 'loc_studio',
              name: 'Góc Bàn Studio Ánh Nắng Tự Nhiên',
              assetType: 'location',
              roleTag: 'BỐI CẢNH DEMO',
              promptToken:
                'Bright minimalist modern Vietnamese lifestyle tabletop with warm oak wood, soft sunlit linen curtains, ceramic accent props',
              imagePrompt:
                'Clean editorial lifestyle interior photograph of a sunlit warm oak table beside sheer white curtains, soft morning sunbeams and botanical shadows, refined minimalist commercial backdrop.',
            },
          ];

    return {
      channelName: existing?.channelName ?? `Studio Review · ${productTitle}`,
      seriesTitle: existing?.seriesTitle ?? `Chiến Dịch Demo ${productTitle}`,
      episodeTitle: isNextEp
        ? `Tập ${epNum}: Biến Thể Hook Mới Cho ${productTitle}`
        : `Tập 1: Demo Trung Thực ${productTitle}`,
      styleToken:
        existing?.styleToken ||
        'Clean modern commercial macro photography, crisp daylight color science, tactile surface textures, 85mm shallow depth of field',
      lightingLock:
        existing?.lightingLock ||
        'Bright diffused natural window daylight paired with a crisp studio rim light highlighting clean silhouettes',
      negativePromptGlobal:
        existing?.negativePromptGlobal ||
        'warped packaging, garbled text, extra fingers, watermark, low resolution, fast spinning blur',
      hookText: clampHookWords(
        `Ba giây nhìn cận ${productTitle}: điểm khác biệt thấy rõ ngay!`,
        12,
      ),
      thumbnailText: clampThumbnailWords(productTitle, 'DEMO SẢN PHẨM'),
      cliffhangerHook: `Xem thông số chi tiết và ưu đãi chính hãng của ${productTitle} ngay phần mô tả. #Ad`,
      characters,
      beatTemplates: [
        {
          title: 'Hook 3 giây — Cận cảnh mở hộp hút mắt',
          vietnameseNarration: `Ba giây nhìn cận ${productTitle} dưới ánh nắng tự nhiên: thiết kế gọn sắc nét ngay trên bàn làm việc.`,
          subject: productTitle,
          action:
            'revealed smoothly on a warm sunlit oak table as manicured hands gently set it upright facing the camera with clean steady framing',
          environment: 'bright minimalist sunlit modern tabletop with soft linen shadow patterns',
          cameraMovement: 'dolly_in',
          lighting: 'crisp morning window daylight with soft specular studio rim highlights',
          refIndices: [0, 2],
          productLocked: true,
        },
        {
          title: 'Kết cấu & Chi tiết sử dụng thực tế',
          vietnameseNarration: `Điểm đáng chú ý của ${productTitle} nằm ở trải nghiệm sử dụng nhanh gọn, dễ thao tác ngay trong lịch trình bận rộn mỗi ngày.`,
          subject: `${characters[1]?.promptToken ?? 'Modern Vietnamese presenter'} demonstrating the locked reference product`,
          action:
            'holding the product steadily at chest height with the front facing the lens, gesturing naturally toward its sleek form in an honest product showcase',
          environment: 'airy sunlit lifestyle studio corner with soft cream drapes out of focus',
          cameraMovement: 'pan_right',
          lighting: 'even softbox daylight with clean natural skin tones and subtle rim separation',
          refIndices: [0, 1],
          productLocked: true,
        },
        {
          title: 'Cận cảnh chất liệu & Độ hoàn thiện',
          vietnameseNarration: `Quan sát kỹ bề mặt hoàn thiện và chi tiết đóng gói: mọi đường nét của ${productTitle} đều giữ độ chắc tay và sạch sẽ.`,
          subject: productTitle,
          action:
            'resting centered on a travertine stone pedestal with a gentle 15-degree slow camera glide keeping the front surface crisp and undisturbed',
          environment: 'refined minimalist studio tabletop with subtle botanical light dapples',
          cameraMovement: 'orbit_slow',
          lighting: 'soft commercial beauty key light and warm translucent rim reflection',
          refIndices: [0, 2],
          productLocked: true,
        },
        {
          title: 'Bối cảnh đời sống hàng ngày',
          vietnameseNarration: `Dù đặt trên bàn làm việc hay mang theo di chuyển, ${productTitle} hòa hợp tự nhiên vào nhịp sống tối giản hiện đại.`,
          subject: `${characters[1]?.promptToken ?? 'Lifestyle host'} beside ${productTitle}`,
          action:
            'placing the product cleanly next to a notebook and ceramic cup on a tidy wooden desk, nodding with calm appreciation',
          environment: 'sunlit contemporary workspace with warm timber accents',
          cameraMovement: 'dolly_out',
          lighting: 'warm afternoon window light filling the clean room naturally',
          refIndices: [0, 1, 2],
          productLocked: true,
        },
        {
          title: 'Packshot chốt CTA minh bạch #Ad',
          vietnameseNarration: `Tham khảo đầy đủ bảng thành phần và hướng dẫn sử dụng ${productTitle} tại giỏ hàng chính hãng bên dưới.`,
          subject: productTitle,
          action:
            'standing poised and centered in a crisp hero packshot with gentle floating sunlit dust motes and steady front-facing framing',
          environment: 'clean warm stone pedestal with bright soft-focus architectural backdrop',
          cameraMovement: 'static',
          lighting: 'balanced high-end commercial studio key light and subtle halo rim',
          refIndices: [0],
          productLocked: true,
        },
      ],
      worldStateSummary: `Bộ demo thương mại trung thực (honest product demo) cho ${productTitle} đã khóa hình ảnh sản phẩm chuẩn C3.`,
      continuityFacts: [
        `Sản phẩm ${productTitle} áp dụng nghiêm luật giữ nguyên bao bì gốc từ ảnh tham chiếu, cấm xoay 360 độ nhanh.`,
        'Bắt buộc giữ nhãn minh bạch quảng cáo (#Ad) & AI (is_aigc) khi xuất bản.',
      ],
      plotThreadSummary: `Mở rộng biến thể Hook A/B mới cho chiến dịch ${productTitle}.`,
    };
  }

  if (genre === 'scifi_action') {
    const characters: AutopilotCharacterDraft[] =
      isNextEp && existing.existingCharacters.length > 0
        ? existing.existingCharacters
        : [
            {
              tempKey: 'char_hero',
              name: 'Kỹ Sư Chiến Thuật Minh Khôi',
              assetType: 'character',
              roleTag: 'NHÂN VẬT CHÍNH',
              promptToken:
                'Determined Vietnamese sci-fi operative in late 20s wearing sleek matte graphite technical jacket with subtle teal seam piping, short dark hair, focused eyes',
              imagePrompt:
                'Photorealistic 35mm sci-fi cinema portrait of a determined Vietnamese operative in late 20s wearing a matte graphite tactical technical jacket with subtle cyan seam accents, volumetric misty studio lighting, IMAX anamorphic lens flare.',
              wardrobeLock: 'Áo khoác kỹ thuật màu xám graphite viền xanh lam mảnh',
            },
            {
              tempKey: 'loc_citadel',
              name: 'Trạm Điều Khiển Không Gian & Cầu Kính',
              assetType: 'location',
              roleTag: 'BỐI CẢNH CHÍNH',
              promptToken:
                'Monumental futuristic orbital command hall with panoramic curved glass looking out at glowing atmospheric clouds and sleek titanium architecture',
              imagePrompt:
                'Wide IMAX anamorphic cinema still of a monumental futuristic architectural command bridge with sleek dark titanium pillars and luminous horizon clouds outside curved glass, volumetric blue and amber lighting.',
            },
            {
              tempKey: 'prop_core',
              name: 'Lõi Dữ Liệu Lượng Tử',
              assetType: 'prop',
              roleTag: 'ĐẠO CỤ TRUNG TÂM',
              promptToken:
                'Compact translucent crystal-titanium data core pulsing gently with cool cyan volumetric light inside a brushed aluminum containment case',
              imagePrompt:
                'Macro 35mm sci-fi cinema still of a precision translucent crystal-titanium energy core resting in a dark brushed aluminum case, soft cyan internal glow reflecting on wet steel, razor sharp detail.',
            },
          ];

    return {
      channelName: existing?.channelName ?? 'Xưởng Trailer Sci-Fi Điện Ảnh',
      seriesTitle: existing?.seriesTitle ?? topicClean,
      episodeTitle: isNextEp
        ? `Tập ${epNum}: Tín Hiệu Vượt Ngưỡng — ${topicClean}`
        : `Tập 1: Kích Hoạt Giao Thức — ${topicClean}`,
      styleToken:
        existing?.styleToken ||
        'IMAX 35mm anamorphic sci-fi cinema, crisp volumetric atmosphere, deep slate shadows and cool cyan-amber contrast',
      lightingLock:
        existing?.lightingLock ||
        'Volumetric cyan architectural light shafts balanced against dramatic warm amber alert accents',
      negativePromptGlobal:
        existing?.negativePromptGlobal ||
        'cartoon style, blurry motion smear, watermark, extra limbs, distorted text',
      hookText: clampHookWords(
        `Mười lăm giây đếm ngược: lõi năng lượng của ${topicClean} đột ngột thức tỉnh!`,
        12,
      ),
      thumbnailText: clampThumbnailWords(topicClean, 'KÍCH HOẠT LÕI'),
      cliffhangerHook: `Cánh cổng thứ hai vừa tự mở khóa — tín hiệu phản hồi không hề đến từ Trái Đất.`,
      characters,
      beatTemplates: [
        {
          title: 'Khởi động xung lực 3 giây đầu',
          vietnameseNarration: `Toàn bộ trạm điều khiển rung chuyển nhẹ khi lõi lượng tử bất ngờ phát ra xung ánh sáng xanh chưa từng xuất hiện trong lịch sử.`,
          subject: `${characters[2]?.promptToken ?? 'Translucent titanium data core'}`,
          action:
            'pulsing smoothly from dim amber to luminous cyan light as fine metallic dust lifts gently off the dark console around it',
          environment: 'monumental futuristic command hall with towering curved glass panels',
          cameraMovement: 'dolly_in',
          lighting: 'dramatic cool cyan volumetric core glow against dark titanium shadows',
          refIndices: [2, 1],
        },
        {
          title: 'Phản ứng nhanh của nhân vật chính',
          vietnameseNarration: `${characters[0]?.name ?? 'Minh Khôi'} lao qua dãy hành lang kính, ánh mắt tập trung tuyệt đối trước khi hệ thống khóa kín toàn khu vực.`,
          subject: `${characters[0]?.promptToken ?? 'Sci-fi operative'}`,
          action:
            'striding briskly along an illuminated glass skybridge, glancing upward as panoramic structural shutters begin descending smoothly overhead',
          environment: 'sleek high-altitude glass corridor overlooking drifting storm clouds',
          cameraMovement: 'handheld_micro',
          lighting: 'sharp cool overhead strip lights contrasting distant amber horizon light',
          refIndices: [0, 1],
        },
        {
          title: 'Cao trào đối diện tín hiệu lạ',
          vietnameseNarration: `Giữa màn sương ánh sáng bùng lên rực rỡ, hình chiếu quỹ đạo mới hiện rõ ngay trung tâm đài quan sát.`,
          subject: `${characters[0]?.promptToken ?? 'Sci-fi operative'} and ${characters[2]?.promptToken ?? 'quantum core'}`,
          action:
            'standing silhouetted before a sweeping holographic starfield arc rising smoothly above the titanium control dais',
          environment: 'vast circular futuristic observatory bathed in drifting atmospheric haze',
          cameraMovement: 'orbit_slow',
          lighting: 'sweeping volumetric cyan and warm gold backlit beams slicing through mist',
          refIndices: [0, 1, 2],
        },
        {
          title: 'Toàn cảnh quy mô sử thi',
          vietnameseNarration: `Từ độ cao hàng ngàn mét, cả cấu trúc khổng lồ bừng sáng theo nhịp đếm ngược cuối cùng của ${topicClean}.`,
          subject: `${characters[1]?.promptToken ?? 'Monumental futuristic citadel'}`,
          action:
            'revealing concentric glowing ring turbines powering up smoothly beneath parting twilight clouds',
          environment: 'high-altitude cloud deck glowing with electric twilight hues',
          cameraMovement: 'dolly_out',
          lighting: 'epic dusk horizon glow combined with crisp architectural beacon lights',
          refIndices: [1],
        },
        {
          title: 'Cú cắt Cliffhanger mở tập kế tiếp',
          vietnameseNarration: `Ngay giây cuối cùng, cánh cổng ẩn sâu dưới lòng trạm khẽ tách mở để lộ luồng sáng trắng chói lòa.`,
          subject: `${characters[0]?.promptToken ?? 'Sci-fi operative'}`,
          action:
            'shielding his eyes slightly as a vertical beam of crisp white light pours across his determined face from an opening vault door',
          environment: 'dark brushed-steel containment chamber with rising mist',
          cameraMovement: 'zoom_in',
          lighting: 'intense pure white silhouette backlight with sharp rim reflections',
          refIndices: [0],
        },
      ],
      worldStateSummary: `Giao thức cốt lõi của ${topicClean} đã kích hoạt, mở ra bí ẩn mới ở cánh cổng thứ hai.`,
      continuityFacts: [
        `${characters[0]?.name ?? 'Minh Khôi'} đã nắm giữ Lõi Dữ Liệu Lượng Tử.`,
        'Cánh cổng ẩn đã tự mở khóa ở giây cuối cùng của tập này.',
      ],
      plotThreadSummary: `Khám phá nguồn gốc tín hiệu phía sau cánh cổng vừa mở trong ${topicClean}.`,
    };
  }

  if (genre === 'horror_mystery') {
    const characters: AutopilotCharacterDraft[] =
      isNextEp && existing.existingCharacters.length > 0
        ? existing.existingCharacters
        : [
            {
              tempKey: 'char_detective',
              name: 'Điều Tra Viên Hoàng Lâm',
              assetType: 'character',
              roleTag: 'ĐIỀU TRA VIÊN',
              promptToken:
                'Sharp-eyed Vietnamese investigator in early 30s wearing a dark olive rain trench coat, carrying a compact brass flashlight, alert watchful expression',
              imagePrompt:
                'Photorealistic 35mm moody noir cinema portrait of a sharp-eyed Vietnamese investigator in his early 30s wearing a damp dark olive trench coat, holding a warm brass flashlight in foggy night air, film grain, rich shadow detail.',
              wardrobeLock: 'Áo trench coat xanh rêu đậm thấm sương đêm, đèn pin đồng nhỏ',
            },
            {
              tempKey: 'loc_manor',
              name: 'Biệt Thự Cổ Trong Sương Mù',
              assetType: 'location',
              roleTag: 'HIỆN TRƯỜNG BÍ ẨN',
              promptToken:
                'Abandoned French-colonial heritage villa shrouded in dense highland mist at midnight, creaking wooden shutters, faint warm lantern glow inside one upstairs window',
              imagePrompt:
                'Atmospheric 35mm mystery cinema establishing photograph of a weathered colonial heritage villa wrapped in midnight highland fog, wet stone courtyard and a single faint amber light glowing in an upstairs window, eerie stillness.',
            },
            {
              tempKey: 'prop_diary',
              name: 'Cuốn Sổ Ghi Chép Bìa Da Cũ',
              assetType: 'prop',
              roleTag: 'MANH MỐI CHÍNH',
              promptToken:
                'Weathered leather-bound field notebook with yellowed pages, handwritten ink sketches and an old brass key resting beside it',
              imagePrompt:
                'Macro 35mm mystery film still of an old leather-bound diary open on a dusty wooden desk beside an antique brass key, illuminated by a narrow beam of warm flashlight, floating dust motes, deep moody shadows.',
            },
          ];

    return {
      channelName: existing?.channelName ?? 'Hồ Sơ Kỳ Bí & Trinh Thám',
      seriesTitle: existing?.seriesTitle ?? topicClean,
      episodeTitle: isNextEp
        ? `Tập ${epNum}: Manh Mối Trong Căn Phòng Khóa Kín`
        : `Tập 1: Đêm Sương Mù Tại ${topicClean}`,
      styleToken:
        existing?.styleToken ||
        '35mm atmospheric noir mystery cinema, rich shadows, misty depth, tactile moody color grading',
      lightingLock:
        existing?.lightingLock ||
        'Narrow warm flashlight beam cutting through cool moonlit blue-grey highland fog',
      negativePromptGlobal:
        existing?.negativePromptGlobal ||
        'gore, graphic violence, blood splatter, cartoon look, watermark, distorted text',
      hookText: clampHookWords(
        `Nửa đêm sương dày, ngọn đèn tầng hai trong ${topicClean} bỗng tự bật sáng.`,
        12,
      ),
      thumbnailText: clampThumbnailWords(topicClean, 'BÍ ẨN ĐÊM SƯƠNG'),
      cliffhangerHook: `Trang cuối cuốn sổ ghi đúng ngày hôm nay — và chữ ký phía dưới trùng khớp nét chữ của chính người gọi điện.`,
      characters,
      beatTemplates: [
        {
          title: 'Mở màn bầu không khí kỳ bí',
          vietnameseNarration: `Sương đêm phủ trắng lối sỏi ẩm ướt; giữa ngôi nhà đã bỏ trống suốt mười năm, một ô cửa sổ tầng hai bỗng le lói ánh đèn vàng.`,
          subject: `${characters[1]?.promptToken ?? 'Misty heritage villa at midnight'}`,
          action:
            'standing eerily still inside swirling highland mist as a faint amber glow flickers softly behind a single wooden-shuttered upper window',
          environment: 'fog-shrouded colonial stone courtyard lined with tall swaying pine trees',
          cameraMovement: 'dolly_in',
          lighting: 'cool misty moonlight contrasting a lone warm amber window glow',
          refIndices: [1],
        },
        {
          title: 'Tiến sâu vào hiện trường',
          vietnameseNarration: `${characters[0]?.name ?? 'Hoàng Lâm'} rọi tia đèn pin qua hành lang gỗ tĩnh lặng, nơi từng hạt bụi vẫn lơ lửng như vừa có người đi qua.`,
          subject: `${characters[0]?.promptToken ?? 'Vietnamese investigator'}`,
          action:
            'sweeping a narrow warm flashlight beam slowly across tall weathered wooden doors and dusty floorboards, pausing intently at a faint footprint',
          environment: 'shadowy heritage hallway with peeling plaster walls and long window shadows',
          cameraMovement: 'handheld_micro',
          lighting: 'focused golden flashlight cone piercing deep indigo atmospheric darkness',
          refIndices: [0, 1],
        },
        {
          title: 'Phát hiện manh mối trung tâm',
          vietnameseNarration: `Trên chiếc bàn gỗ phủ bụi, cuốn sổ bìa da cũ mở sẵn ở trang có chiếc chìa khóa đồng đặt đè lên sơ đồ tầng hầm.`,
          subject: `${characters[2]?.promptToken ?? 'Weathered leather notebook and brass key'}`,
          action:
            'revealed gradually under the steady beam of a brass flashlight as dust motes drift slowly across yellowed handwritten pages',
          environment: 'silent antique study room with tall dark bookshelves',
          cameraMovement: 'tilt_down',
          lighting: 'tight directional warm beam surrounded by soft noir vignette shadows',
          refIndices: [2],
        },
        {
          title: 'Bóng dáng lướt qua khung cửa',
          vietnameseNarration: `Một tiếng cót két khẽ vang lên từ cầu thang gỗ — khi ánh đèn xoay ngược lại, tấm rèm ren chỉ còn khẽ đung đưa trong gió lạnh.`,
          subject: 'Sheer vintage lace curtain billowing gently beside an open wooden corridor doorway',
          action:
            'shifting slowly in a sudden cold night draft as a distant silhouette dissolves into mist beyond the archway',
          environment: 'creaking upper-floor landing of the antique villa',
          cameraMovement: 'pan_left',
          lighting: 'pale silver moonlight streaming through tall narrow corridor windows',
          refIndices: [1],
        },
        {
          title: 'Cú chốt lật mở bí ẩn',
          vietnameseNarration: `Ánh đèn dừng lại ở dòng chữ cuối trang sổ: mốc thời gian ghi đúng đêm nay, mở ra manh mối đáng sợ nhất cho tập sau.`,
          subject: `${characters[0]?.promptToken ?? 'Vietnamese investigator'}`,
          action:
            'lowering the notebook slightly as his eyes widen in quiet realization, cold night mist drifting past the open window behind him',
          environment: 'dim antique study lit by moonlight and a single warm flashlight bounce',
          cameraMovement: 'zoom_in',
          lighting: 'chiaroscuro side light sculpting tense watchful eyes',
          refIndices: [0, 2],
        },
      ],
      worldStateSummary: `Tập ${epNum} mở khóa manh mối cuốn sổ da và chiếc chìa khóa đồng tại ${topicClean}.`,
      continuityFacts: [
        `${characters[0]?.name ?? 'Hoàng Lâm'} đã tìm thấy cuốn sổ ghi chép và chìa khóa tầng hầm.`,
        'Danh tính người bật đèn tầng hai vẫn là ẩn số lớn sang tập tiếp theo.',
      ],
      plotThreadSummary: `Truy tìm nguồn gốc chiếc chìa khóa đồng và tầng hầm bí mật trong ${topicClean}.`,
    };
  }

  // Generic / Lifestyle / Custom Topic — tailored directly to the user's exact topic!
  const characters: AutopilotCharacterDraft[] =
    isNextEp && existing.existingCharacters.length > 0
      ? existing.existingCharacters
      : [
          {
            tempKey: 'char_lead',
            name: `Nhân Vật Chính · ${topicClean.slice(0, 28)}`,
            assetType: 'character',
            roleTag: 'NHÂN VẬT CHÍNH',
            promptToken:
              'Expressive modern Vietnamese lead character in late 20s wearing understated contemporary smart-casual attire, authentic natural charisma and warm focused gaze',
            imagePrompt:
              'Photorealistic 35mm cinema portrait of an expressive modern Vietnamese lead character in their late 20s wearing tailored contemporary smart-casual attire, golden hour urban backdrop softly blurred, crisp natural skin detail, shallow depth of field.',
            wardrobeLock: 'Trang phục hiện đại tối giản tông trung tính thanh lịch',
          },
          {
            tempKey: 'char_partner',
            name: 'Nhân Vật Đồng Hành',
            assetType: 'character',
            roleTag: 'NHÂN VẬT PHỤ',
            promptToken:
              'Warm charismatic Vietnamese companion in late 20s in modern layered casual jacket, expressive gestures, natural editorial look',
            imagePrompt:
              'Photorealistic 35mm film portrait of a charismatic Vietnamese companion in their late 20s wearing a modern earth-tone jacket, warm natural window light, cinematic bokeh background.',
            wardrobeLock: 'Áo khoác tông đất hiện đại, phong thái tự nhiên',
          },
          {
            tempKey: 'loc_main',
            name: `Bối Cảnh Chính · ${topicClean.slice(0, 32)}`,
            assetType: 'location',
            roleTag: 'BỐI CẢNH CHÍNH',
            promptToken:
              'Atmospheric modern Vietnamese urban setting with warm golden hour sunlight filtering through trees and contemporary glass-and-wood architecture',
            imagePrompt:
              'Wide 35mm cinematic establishing photograph of a vibrant contemporary Vietnamese architectural space bathed in golden hour sunlight, warm wood and glass reflections, inviting depth and authentic atmosphere.',
          },
        ];

  return {
    channelName: existing?.channelName ?? `Kênh Sáng Tạo · ${topicClean.slice(0, 36)}`,
    seriesTitle: existing?.seriesTitle ?? topicClean,
    episodeTitle: isNextEp
      ? `Tập ${epNum}: Diễn Biến Mới Của ${topicClean}`
      : `Tập 1: ${topicClean}`,
    styleToken:
      existing?.styleToken ||
      `35mm contemporary cinematic storytelling, natural film color grading, shallow depth of field, mood aligned with ${moodHint}`,
    lightingLock:
      existing?.lightingLock ||
      'Warm golden hour natural key light paired with crisp ambient fill and gentle rim highlights',
    negativePromptGlobal:
      existing?.negativePromptGlobal ||
      'watermark, blurry, distorted faces, extra fingers, text glitches',
    hookText: clampHookWords(
      `Ba giây đầu tiên thay đổi hoàn toàn góc nhìn về ${topicClean}!`,
      12,
    ),
    thumbnailText: clampThumbnailWords(topicClean, 'CÂU CHUYỆN MỚI'),
    cliffhangerHook: `Lựa chọn tiếp theo sẽ quyết định toàn bộ kết cục của ${topicClean} ở tập ${epNum + 1}.`,
    characters,
    beatTemplates: [
      {
        title: 'Mở đầu trực diện thu hút 3 giây đầu',
        vietnameseNarration: `Chỉ trong khoảnh khắc đầu tiên, ${topicClean} hé lộ chi tiết bất ngờ buộc người xem phải dừng lại theo dõi.`,
        subject: `${characters[0]?.promptToken ?? 'Modern Vietnamese lead character'}`,
        action:
          'turning purposefully toward an unexpected detail in the foreground, subtle emotion registering across an expressive face',
        environment:
          characters[2]?.promptToken ?? 'contemporary golden-hour Vietnamese architectural space',
        cameraMovement: 'dolly_in',
        lighting: 'warm golden hour sunlight catching natural rim highlights and rich depth',
        refIndices: [0, 2],
      },
      {
        title: 'Thiết lập không gian & Nhịp câu chuyện',
        vietnameseNarration: `Không gian mở rộng dần để lộ toàn bộ bối cảnh và những dấu hiệu đầu tiên dẫn vào trọng tâm của ${topicClean}.`,
        subject: `${characters[2]?.promptToken ?? 'Contemporary architectural setting'}`,
        action:
          'unfolding smoothly with gentle natural movement of light, shadows, and authentic everyday atmosphere',
        environment: 'spacious sunlit interior transitioning to a vibrant city view',
        cameraMovement: 'pan_right',
        lighting: 'layered warm natural sunlight filtering through slatted glass and foliage',
        refIndices: [2],
      },
      {
        title: 'Tương tác & Xung đột trọng tâm',
        vietnameseNarration: `Hai nhân vật đối diện nhau trước lựa chọn không dễ dàng, đẩy cảm xúc câu chuyện lên nấc thang cao hơn.`,
        subject: `${characters[0]?.promptToken ?? 'Lead character'} and ${characters[1]?.promptToken ?? 'Companion'}`,
        action:
          'exchanging a tense thoughtful look across a wooden table, quiet body language conveying unspoken stakes',
        environment: 'warm contemporary cafe-studio space with soft evening light outside',
        cameraMovement: 'orbit_slow',
        lighting: 'soft practical tungsten lamps balancing cool twilight through wide windows',
        refIndices: [0, 1],
      },
      {
        title: 'Khoảnh khắc bước ngoặt cảm xúc',
        vietnameseNarration: `Một quyết định dứt khoát được đưa ra ngay lúc tưởng chừng mọi thứ đi vào ngõ cụt.`,
        subject: `${characters[0]?.promptToken ?? 'Lead character'}`,
        action:
          'pausing beside a panoramic window, eyes narrowing with newfound clarity before stepping decisively forward',
        environment: 'glass-walled gallery corridor glowing with twilight reflections',
        cameraMovement: 'zoom_in',
        lighting: 'dramatic directional twilight side light with warm golden edge highlights',
        refIndices: [0],
      },
      {
        title: 'Gợi mở Cliffhanger sang tập sau',
        vietnameseNarration: `Ánh đèn thành phố lên màu cũng là lúc cánh cửa mới của ${topicClean} mở ra cho chặng kế tiếp.`,
        subject: `${characters[0]?.promptToken ?? 'Lead character'} walking toward the illuminated horizon`,
        action:
          'moving steadily away along a reflective walkway as warm city lights bloom softly in the background',
        environment: 'open contemporary promenade at blue hour with luminous reflections',
        cameraMovement: 'dolly_out',
        lighting: 'atmospheric blue-hour sky contrasted with warm golden streetlamp glow',
        refIndices: [0, 2],
      },
    ],
    worldStateSummary: `Tập ${epNum} hoàn thiện mở màn và bước ngoặt đầu tiên cho dự án "${topicClean}".`,
    continuityFacts: [
      `Giữ thống nhất phong cách hình ảnh và tạo hình nhân vật xuyên suốt series "${topicClean}".`,
    ],
    plotThreadSummary: `Mở rộng bước ngoặt tiếp theo của "${topicClean}" sang tập ${epNum + 1}.`,
  };
}

/**
 * Injects Episode N `inheritedStateIn` (`characters`, `propsHeld`, `continuityFacts`, `cliffhanger`,
 * and Closing Hero Frame continuity) across ALL 6 genres whenever `mode === 'next_episode'`.
 */
function applyCrossGenreContinuationMemory(
  blueprint: OfflineGenreBlueprint,
  existing: ExistingSeriesContext | null,
  isNextEp: boolean,
  epNum: number,
): OfflineGenreBlueprint {
  if (!isNextEp || !existing) return blueprint;

  const stateIn = existing.inheritedStateIn;
  const prevChars = stateIn.characters ?? [];
  const propsHeld = Array.from(
    new Set(prevChars.flatMap((c) => c.propsHeld ?? []).map((p) => p.trim()).filter(Boolean)),
  );
  const worldFacts = (stateIn.continuityFacts ?? []).map((f) => f.trim()).filter(Boolean);
  const prevCliffhanger = existing.prevCliffhanger?.trim() || stateIn.cliffhangerHook?.trim() || '';
  const hasFinalFrame = Boolean(stateIn.finalFramePath);

  const leadState = prevChars[0];
  const wardrobeCue = leadState?.wardrobe?.trim() || '';
  const propsSummary = propsHeld.length > 0 ? propsHeld.slice(0, 3).join(', ') : '';

  const updatedTemplates = blueprint.beatTemplates.map((beat, idx) => {
    if (idx !== 0) return beat;
    const continuationNarrationPrefix = prevCliffhanger
      ? `Nối tiếp ngay sau diễn biến tập ${Math.max(1, epNum - 1)}: `
      : '';
    const openingActionContinuity = hasFinalFrame
      ? 'continuing seamlessly from the closing posture and lighting of the previous episode hero frame, '
      : 'picking up seamlessly from the final beat of the previous episode, ';
    const propClause = propsSummary
      ? ` while keeping visible continuity with ${sanitizeFlowPrompt(propsSummary).replace(/\.$/, '')}`
      : '';

    return {
      ...beat,
      title: `Nối nhịp trực tiếp từ Tập ${Math.max(1, epNum - 1)}`,
      vietnameseNarration: beat.vietnameseNarration.startsWith('Ngay sau')
        ? beat.vietnameseNarration
        : `${continuationNarrationPrefix}${beat.vietnameseNarration}`,
      action: `${openingActionContinuity}${beat.action}${propClause}`,
    };
  });

  const mergedContinuityFacts = Array.from(
    new Set([
      ...worldFacts.slice(-4),
      ...(wardrobeCue && leadState ? [`Kế thừa trang phục ${leadState.name}: ${wardrobeCue}`] : []),
      ...(propsSummary ? [`Đạo cụ đang giữ từ tập trước: ${propsSummary}`] : []),
      ...(hasFinalFrame ? [`Khung hình mở đầu tập ${epNum} nối trực tiếp từ Closing Hero Frame tập ${Math.max(1, epNum - 1)}.`] : []),
      ...blueprint.continuityFacts,
    ]),
  );

  const tunedHook =
    prevCliffhanger && !blueprint.hookText.includes(`Tập ${epNum}`)
      ? clampHookWords(
          `Ngay sau tập ${Math.max(1, epNum - 1)}: ${blueprint.hookText}`,
          existing.nextEpisodeTuning?.targetHookWordsMax ?? 12,
        )
      : blueprint.hookText;

  return {
    ...blueprint,
    hookText: tunedHook,
    beatTemplates: updatedTemplates,
    worldStateSummary: prevCliffhanger
      ? `${blueprint.worldStateSummary} (Nối trực tiếp từ cliffhanger: ${prevCliffhanger.slice(0, 120)})`
      : blueprint.worldStateSummary,
    continuityFacts: mergedContinuityFacts,
  };
}

/**
 * Derives a clean, jargon-free visual continuity bridge phrase (`exitPose -> entryPose`)
 * so consecutive shots smoothly match physical blocking, gaze direction, and motion momentum.
 */
function buildExitToEntryPoseBridge(prevAction: string, prevCamera: CameraMovement): string {
  const lower = prevAction.toLowerCase();
  if (/turning|glancing|looking|eyes|gaze/.test(lower)) {
    return 'continuing directly from the previous gaze direction and subtle head turn';
  }
  if (/stepping|walking|striding|advancing|moving|gliding/.test(lower)) {
    return 'carrying forward the uninterrupted forward momentum and body posture from the previous beat';
  }
  if (/holding|gripping|placing|sliding|reaching|covering|catching/.test(lower)) {
    return 'matching hand placement and natural posture smoothly from the previous frame';
  }
  if (/pausing|standing|freezing|resting|shielding/.test(lower)) {
    return 'picking up smoothly from the held stillness and framing of the preceding moment';
  }
  if (prevCamera === 'dolly_in' || prevCamera === 'zoom_in') {
    return 'evolving naturally from the tightened intimate posture of the previous shot';
  }
  return 'maintaining seamless physical posture and eye-line continuity from the preceding shot';
}

function synthesizeOfflinePlan(
  req: AutopilotPlanRequest,
  existing: ExistingSeriesContext | null,
  warning?: string,
): AutopilotPlanResponse {
  const isNextEp = req.mode === 'next_episode' && existing !== null;
  const epNum = existing ? existing.nextEpisodeNumber : 1;
  const blueprint = applyCrossGenreContinuationMemory(
    buildGenreOfflineBlueprint(req, existing),
    existing,
    isNextEp,
    epNum,
  );
  const aspectRatio = existing?.aspectRatio ?? req.aspectRatio;
  const audioMode = req.audioMode ?? existing?.audioMode ?? 'voiceover_first';
  const caseId = req.caseId ?? existing?.caseId ?? 'C2';
  const shotCount = Math.max(3, Math.min(8, req.shotCount));
  const durations = distributeShotDurations(req.durationSec, shotCount);

  const shots: AutopilotShotDraft[] = [];
  for (let i = 0; i < shotCount; i++) {
    const template =
      blueprint.beatTemplates[i] ??
      blueprint.beatTemplates[i % blueprint.beatTemplates.length]!;
    const shotCode = `E${String(epNum).padStart(2, '0')}-SH${String(i + 1).padStart(2, '0')}`;
    const refKeys = template.refIndices
      .map((idx) => blueprint.characters[idx]?.tempKey)
      .filter((k): k is string => Boolean(k))
      .slice(0, 3);

    const productPlateLocked = Boolean(template.productLocked || caseId === 'C3');
    const safeCamera: CameraMovement =
      productPlateLocked && template.cameraMovement === 'orbit_360_rapid'
        ? 'dolly_in'
        : template.cameraMovement;

    const flowMode: ShotOperationMode =
      caseId === 'C6' && refKeys.length === 0
        ? 'first_last_frame'
        : refKeys.length > 0
          ? 'ingredients_to_video'
          : 'text_to_video';

    // Chain exitPose -> entryPose smoothly across consecutive shots (P1-4)
    const prevShot = i > 0 ? shots[i - 1] : null;
    const chainedAction = prevShot
      ? `${buildExitToEntryPoseBridge(prevShot.action, prevShot.cameraMovement)}, ${template.action}`
      : template.action;

    const compiledPrompt = compileCleanFlowPrompt({
      aspectRatio,
      cameraMovement: safeCamera,
      subject: template.subject,
      action: chainedAction,
      environment: template.environment,
      lighting: template.lighting,
      styleToken: blueprint.styleToken,
      audioMode,
      productPlateLocked,
      centerSafeFraming: true,
    });

    const startFramePath =
      i === 0 && existing?.inheritedStateIn.finalFramePath
        ? existing.inheritedStateIn.finalFramePath
        : null;

    shots.push({
      shotCode,
      title:
        i < blueprint.beatTemplates.length
          ? template.title
          : `${template.title} (Nhịp ${i + 1})`,
      vietnameseNarration: template.vietnameseNarration,
      subtitleText: template.vietnameseNarration,
      transitionType: i === 0 || caseId === 'C6' ? 'cut' : 'fade',
      branchRole:
        caseId === 'C3' ? (productPlateLocked ? 'ugc_locked_body' : 'ugc_hooks') : 'main',
      startFramePath,
      endFramePath: null,
      subject: sanitizeFlowPrompt(template.subject).replace(/\.$/, ''),
      action: sanitizeFlowPrompt(chainedAction).replace(/\.$/, ''),
      environment: sanitizeFlowPrompt(template.environment).replace(/\.$/, ''),
      cameraMovement: safeCamera,
      lighting: sanitizeFlowPrompt(template.lighting).replace(/\.$/, ''),
      flowMode,
      durationSec: durations[i] ?? 6,
      audioMode,
      referenceTempKeys: refKeys,
      compiledPrompt,
    });
  }

  const scriptText = [
    blueprint.hookText,
    ...shots.map((s) => s.vietnameseNarration).filter(Boolean),
    blueprint.cliffhangerHook,
  ]
    .filter((v, idx, arr) => v && arr.indexOf(v) === idx)
    .join(' ');

  const prevCharByName = new Map(
    (existing?.inheritedStateIn.characters ?? []).map((c) => [c.name.trim().toLowerCase(), c]),
  );
  const stateOutDraft: EpisodeStateLedger = {
    episodeNumber: epNum,
    worldStateSummary: blueprint.worldStateSummary,
    characters: blueprint.characters
      .filter((c) => c.assetType === 'character')
      .map((c) => {
        const inheritedChar = prevCharByName.get(c.name.trim().toLowerCase());
        const currentProps = blueprint.characters
          .filter((x) => x.assetType === 'prop' || x.assetType === 'product_plate')
          .map((x) => x.name);
        return {
          name: c.name,
          location:
            inheritedChar?.location ||
            blueprint.characters.find((x) => x.assetType === 'location')?.name ||
            'Bối cảnh chính',
          wardrobe: c.wardrobeLock ?? inheritedChar?.wardrobe ?? 'Trang phục đã khóa trong Visual Bible',
          physicalCondition: inheritedChar?.physicalCondition ?? 'Ổn định',
          emotionalArc: `Diễn biến tập ${epNum}: căng thẳng tăng dần`,
          propsHeld: Array.from(new Set([...(inheritedChar?.propsHeld ?? []), ...currentProps])),
        };
      }),
    activePlotThreads: [
      ...(existing?.inheritedStateIn.activePlotThreads ?? []),
      {
        id: `pt_ep_${epNum}`,
        summary: blueprint.plotThreadSummary,
        status: 'escalated',
      },
    ],
    continuityFacts: [
      ...(existing?.inheritedStateIn.continuityFacts ?? []),
      ...blueprint.continuityFacts,
    ],
    cliffhangerHook: blueprint.cliffhangerHook,
  };

  const jargonLeaks = Array.from(
    new Set(
      shots.flatMap((s) => findPromptJargonLeaks(s.compiledPrompt)),
    ),
  );

  return {
    modeUsed: 'smart_offline',
    modelUsed: 'smart-offline-synthesizer-v2',
    ...(warning ? { warning } : {}),
    channelName: blueprint.channelName,
    seriesTitle: blueprint.seriesTitle,
    episodeTitle: blueprint.episodeTitle,
    episodeNumber: epNum,
    caseId,
    aspectRatio,
    audioMode,
    styleToken: blueprint.styleToken,
    lightingLock: blueprint.lightingLock,
    negativePromptGlobal: blueprint.negativePromptGlobal,
    hookText: blueprint.hookText,
    thumbnailText: blueprint.thumbnailText,
    scriptText,
    cliffhangerHook: blueprint.cliffhangerHook,
    ...(existing ? { stateIn: existing.inheritedStateIn } : {}),
    stateOutDraft,
    characters: blueprint.characters.map((c) => ({
      ...c,
      promptToken: sanitizeFlowPrompt(c.promptToken || c.name),
      imagePrompt: sanitizeFlowPrompt(c.imagePrompt || c.promptToken || c.name),
    })),
    shots,
    jargonLeaks,
  };
}

// ============================================================================
// Normalization & Sanitization for Live Gemini / External JSON Import
// ============================================================================

function normalizePlanPayload(
  raw: Record<string, unknown>,
  req: Partial<AutopilotPlanRequest>,
  existing: ExistingSeriesContext | null,
  meta: { modeUsed: 'live_gemini' | 'smart_offline'; modelUsed: string; warning?: string },
): AutopilotPlanResponse {
  const caseId = normalizeCaseId(raw.caseId ?? req.caseId, existing?.caseId ?? 'C2');
  const aspectRatio = normalizeAspectRatio(
    raw.aspectRatio ?? req.aspectRatio,
    existing?.aspectRatio ?? '9:16',
  );
  const audioMode = normalizeAudioMode(
    raw.audioMode ?? req.audioMode,
    existing?.audioMode ?? 'voiceover_first',
  );
  const epNum = Math.max(
    1,
    Math.round(Number(raw.episodeNumber ?? existing?.nextEpisodeNumber ?? 1) || 1),
  );

  const topicFallback = cleanTopicLabel(req.topic ?? 'Dự Án Phim Mới');
  const channelName = String(raw.channelName ?? existing?.channelName ?? `Kênh ${topicFallback}`).trim();
  const seriesTitle = String(raw.seriesTitle ?? existing?.seriesTitle ?? topicFallback).trim();
  const episodeTitle = String(
    raw.episodeTitle ?? raw.title ?? `Tập ${epNum}: ${topicFallback}`,
  ).trim();
  const styleToken = sanitizeFlowPrompt(
    String(
      raw.styleToken ??
        existing?.styleToken ??
        '35mm cinematic realism, cohesive color grading, shallow depth of field',
    ),
  );
  const lightingLock = sanitizeFlowPrompt(
    String(
      raw.lightingLock ??
        existing?.lightingLock ??
        'Balanced atmospheric key lighting with rich natural shadows',
    ),
  );
  const negativePromptGlobal = String(
    raw.negativePromptGlobal ??
      existing?.negativePromptGlobal ??
      'watermark, blurry, distorted text, morphing fingers',
  ).trim();

  // Characters & Assets normalization (preserve existing asset links when continuing a series)
  const existingByKey = new Map(
    (existing?.existingCharacters ?? []).map((c) => [c.tempKey.toLowerCase(), c]),
  );
  const existingByName = new Map(
    (existing?.existingCharacters ?? []).map((c) => [c.name.trim().toLowerCase(), c]),
  );

  const rawChars = Array.isArray(raw.characters) ? raw.characters : [];
  const characters: AutopilotCharacterDraft[] = rawChars
    .map((item, idx): AutopilotCharacterDraft | null => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const name = String(obj.name ?? '').trim();
      if (!name) return null;
      const rawKey = String(obj.tempKey ?? obj.key ?? `char_${idx + 1}`).trim();
      const matched =
        existingByKey.get(rawKey.toLowerCase()) ??
        existingByName.get(name.toLowerCase());

      const rawToken = String(obj.promptToken ?? obj.description ?? matched?.promptToken ?? name);
      const rawImgPrompt = String(obj.imagePrompt ?? obj.prompt ?? rawToken);

      return {
        tempKey: matched?.tempKey ?? rawKey,
        existingAssetId:
          typeof obj.existingAssetId === 'string'
            ? obj.existingAssetId
            : matched?.existingAssetId,
        name,
        assetType: normalizeAssetType(obj.assetType ?? matched?.assetType),
        roleTag: String(obj.roleTag ?? obj.role ?? matched?.roleTag ?? 'NHÂN VẬT').trim(),
        promptToken: sanitizeFlowPrompt(rawToken),
        imagePrompt: sanitizeFlowPrompt(rawImgPrompt),
        wardrobeLock:
          typeof obj.wardrobeLock === 'string'
            ? obj.wardrobeLock.trim()
            : matched?.wardrobeLock,
        tempImageUrl:
          typeof obj.tempImageUrl === 'string' ? obj.tempImageUrl : matched?.tempImageUrl,
        tempImagePath:
          typeof obj.tempImagePath === 'string' ? obj.tempImagePath : matched?.tempImagePath,
      };
    })
    .filter((c): c is AutopilotCharacterDraft => c !== null);

  if (characters.length === 0 && existing && existing.existingCharacters.length > 0) {
    characters.push(...existing.existingCharacters);
  }

  const validTempKeys = new Set(characters.map((c) => c.tempKey));

  // Shots normalization + strict prompt sanitization
  const rawShots = Array.isArray(raw.shots) ? raw.shots : [];
  const shots: AutopilotShotDraft[] = rawShots
    .map((item, idx): AutopilotShotDraft | null => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const shotCode = String(
        obj.shotCode ?? `E${String(epNum).padStart(2, '0')}-SH${String(idx + 1).padStart(2, '0')}`,
      ).trim();
      const title = String(obj.title ?? `Cảnh ${idx + 1}`).trim();
      const vietnameseNarration = String(
        obj.vietnameseNarration ?? obj.narration ?? obj.voiceover ?? '',
      ).trim();

      const rawSubject = String(obj.subject ?? characters[0]?.name ?? title).trim();
      const rawAction = String(
        obj.action ?? 'performing an expressive cinematic beat with clear visual tension',
      ).trim();
      const rawEnv = String(obj.environment ?? obj.setting ?? '').trim();
      const rawLighting = String(obj.lighting ?? lightingLock).trim();
      const shotAudio = normalizeAudioMode(obj.audioMode, audioMode);

      const rawRefs = Array.isArray(obj.referenceTempKeys)
        ? obj.referenceTempKeys.map(String)
        : Array.isArray(obj.references)
          ? obj.references.map(String)
          : [];
      const referenceTempKeys = Array.from(
        new Set(rawRefs.filter((k) => validTempKeys.has(k))),
      ).slice(0, 3);

      const productPlateLocked =
        caseId === 'C3' ||
        characters.some(
          (c) => c.assetType === 'product_plate' && referenceTempKeys.includes(c.tempKey),
        );

      let cameraMovement = normalizeCamera(obj.cameraMovement ?? obj.camera, 'dolly_in');
      if (productPlateLocked && cameraMovement === 'orbit_360_rapid') {
        cameraMovement = 'dolly_in';
      }

      const flowMode = normalizeFlowMode(
        obj.flowMode ?? obj.operationMode,
        referenceTempKeys.length,
        caseId,
      );

      const durationSec = Math.max(
        2,
        Math.min(20, Number(obj.durationSec ?? obj.duration ?? 6) || 6),
      );

      const rawCompiled = String(obj.compiledPrompt ?? obj.prompt ?? obj.flowPrompt ?? '').trim();
      let compiledPrompt = rawCompiled ? sanitizeFlowPrompt(rawCompiled) : '';

      if (!compiledPrompt || compiledPrompt.length < 24) {
        compiledPrompt = compileCleanFlowPrompt({
          aspectRatio,
          cameraMovement,
          subject: rawSubject,
          action: rawAction,
          environment: rawEnv,
          lighting: rawLighting,
          styleToken,
          audioMode: shotAudio,
          productPlateLocked,
          centerSafeFraming: true,
        });
      } else if (
        shotAudio === 'voiceover_first' &&
        !/no spoken dialogue|no lip movement|silent lips/i.test(compiledPrompt)
      ) {
        compiledPrompt = sanitizeFlowPrompt(
          `${compiledPrompt} ${audioModeToCleanDirection('voiceover_first')}`,
        );
      }

      const transitionRaw = String(obj.transitionType ?? '').trim();
      const transitionType: 'cut' | 'fade' | 'dissolve' =
        transitionRaw === 'fade' || transitionRaw === 'dissolve' ? transitionRaw : 'cut';
      const branchRaw = String(obj.branchRole ?? '').trim();
      const branchRole: 'main' | 'ugc_hooks' | 'ugc_locked_body' =
        branchRaw === 'ugc_hooks' || branchRaw === 'ugc_locked_body'
          ? branchRaw
          : caseId === 'C3'
            ? productPlateLocked
              ? 'ugc_locked_body'
              : 'ugc_hooks'
            : 'main';
      const startFramePath =
        typeof obj.startFramePath === 'string' && obj.startFramePath.trim()
          ? obj.startFramePath.trim()
          : idx === 0 && existing?.inheritedStateIn.finalFramePath
            ? existing.inheritedStateIn.finalFramePath
            : null;
      const endFramePath =
        typeof obj.endFramePath === 'string' && obj.endFramePath.trim()
          ? obj.endFramePath.trim()
          : null;

      return {
        shotCode,
        title,
        vietnameseNarration,
        subtitleText:
          typeof obj.subtitleText === 'string' && obj.subtitleText.trim()
            ? obj.subtitleText.trim()
            : vietnameseNarration,
        transitionType,
        branchRole,
        startFramePath,
        endFramePath,
        subject: sanitizeFlowPrompt(rawSubject).replace(/\.$/, '') || rawSubject,
        action: sanitizeFlowPrompt(rawAction).replace(/\.$/, '') || rawAction,
        environment: sanitizeFlowPrompt(rawEnv).replace(/\.$/, ''),
        cameraMovement,
        lighting: sanitizeFlowPrompt(rawLighting).replace(/\.$/, '') || lightingLock,
        flowMode,
        durationSec,
        audioMode: shotAudio,
        referenceTempKeys,
        compiledPrompt,
      };
    })
    .filter((s): s is AutopilotShotDraft => s !== null);

  if (shots.length === 0) {
    // Fallback to offline shots if external JSON had empty shots array
    const fallback = synthesizeOfflinePlan(
      {
        mode: req.mode ?? 'new_series',
        topic: topicFallback,
        caseId,
        aspectRatio,
        durationSec: req.durationSec ?? 45,
        shotCount: req.shotCount ?? 4,
        mood: req.mood ?? 'kịch tính',
        audioMode,
        language: req.language ?? 'vi-VN',
      },
      existing,
      meta.warning,
    );
    return {
      ...fallback,
      channelName,
      seriesTitle,
      episodeTitle,
      characters: characters.length > 0 ? characters : fallback.characters,
    };
  }

  const hookText = clampHookWords(
    String(
      raw.hookText ??
        raw.hook ??
        shots[0]?.vietnameseNarration ??
        `Ngay giây đầu tiên: ${episodeTitle} đảo ngược hoàn toàn cục diện!`,
    ),
    12,
  );
  const thumbnailText = clampThumbnailWords(
    String(raw.thumbnailText ?? raw.thumbnailTitle ?? seriesTitle),
  );
  const cliffhangerHook = String(
    raw.cliffhangerHook ??
      raw.cliffhanger ??
      shots[shots.length - 1]?.vietnameseNarration ??
      `Bí mật lớn nhất của ${seriesTitle} chỉ vừa mới bắt đầu.`,
  ).trim();
  const scriptText =
    String(raw.scriptText ?? raw.script ?? '').trim() ||
    [hookText, ...shots.map((s) => s.vietnameseNarration).filter(Boolean), cliffhangerHook]
      .filter(Boolean)
      .join(' ');

  const rawStateOut =
    raw.stateOutDraft && typeof raw.stateOutDraft === 'object'
      ? (raw.stateOutDraft as Record<string, unknown>)
      : null;

  const stateOutDraft: EpisodeStateLedger = {
    episodeNumber: epNum,
    worldStateSummary: String(
      rawStateOut?.worldStateSummary ??
        `Hoàn tất diễn biến tập ${epNum}: ${episodeTitle}.`,
    ),
    characters: Array.isArray(rawStateOut?.characters)
      ? (rawStateOut.characters as EpisodeStateLedger['characters'])
      : characters
          .filter((c) => c.assetType === 'character')
          .map((c) => ({
            name: c.name,
            location: 'Bối cảnh chính',
            wardrobe: c.wardrobeLock ?? 'Trang phục đã khóa',
            physicalCondition: 'Ổn định',
            emotionalArc: `Cao trào tập ${epNum}`,
            propsHeld: [],
          })),
    activePlotThreads: Array.isArray(rawStateOut?.activePlotThreads)
      ? (rawStateOut.activePlotThreads as EpisodeStateLedger['activePlotThreads'])
      : [
          {
            id: `pt_ep_${epNum}`,
            summary: cliffhangerHook,
            status: 'escalated',
          },
        ],
    continuityFacts: Array.isArray(rawStateOut?.continuityFacts)
      ? rawStateOut.continuityFacts.map(String)
      : [`Tập ${epNum} gồm ${shots.length} cảnh quay đồng bộ nhân vật.`],
    cliffhangerHook: String(rawStateOut?.cliffhangerHook ?? cliffhangerHook),
  };

  const jargonLeaks = Array.from(
    new Set(shots.flatMap((s) => findPromptJargonLeaks(s.compiledPrompt))),
  );

  return {
    modeUsed: meta.modeUsed,
    modelUsed: meta.modelUsed,
    ...(meta.warning ? { warning: meta.warning } : {}),
    channelName,
    seriesTitle,
    episodeTitle,
    episodeNumber: epNum,
    caseId,
    aspectRatio,
    audioMode,
    styleToken,
    lightingLock,
    negativePromptGlobal,
    hookText,
    thumbnailText,
    scriptText,
    cliffhangerHook,
    ...(existing ? { stateIn: existing.inheritedStateIn } : {}),
    stateOutDraft,
    characters,
    shots,
    jargonLeaks,
  };
}

// ============================================================================
// 1. POST /api/ai/autopilot/plan
// ============================================================================

const AUTOPILOT_SYSTEM_INSTRUCTION = `You are a master Vietnamese Showrunner and Hollywood Google Flow (Veo 3.1 / Gemini Omni 1.2) Cinematographer.
Return ONLY valid JSON with NO markdown fences and NO commentary.
Rules:
1. Editorial copy (channelName, seriesTitle, episodeTitle, hookText, thumbnailText, scriptText, cliffhangerHook, shots[].title, shots[].vietnameseNarration, stateOutDraft) MUST be crisp, dramatic, natural Vietnamese.
2. hookText MUST be <= 12 words with immediate visual action at 0.0s and an open loop (NO greetings like "Xin chào").
3. thumbnailText MUST be 2-4 uppercase Vietnamese words.
4. Visual prompts (styleToken, lightingLock, characters[].promptToken, characters[].imagePrompt, shots[].subject, shots[].action, shots[].environment, shots[].lighting, shots[].compiledPrompt) MUST be vivid, natural cinematic English ready to paste directly into Google Flow.
5. STRICT ZERO-JARGON RULE: NEVER include raw enum names or internal code tokens such as "dolly_in", "tilt_down", "pan_left", "orbit_slow", "voiceover_first", "native_dialogue_hero", "lyria_bpm_grid", "TTS track", "synced to Lyria", "Model: nano-banana", "$0.0336/1K", "product_plate", or double periods ".." inside compiledPrompt or imagePrompt.
6. When audioMode is "voiceover_first", every shot's compiledPrompt MUST end with natural ambience and "no spoken dialogue or lip movement".
7. When caseId is "C3", NEVER use "orbit_360_rapid" and NEVER redescribe printed package text; use "exact locked product from the reference image, preserve original packaging unmodified".
8. Never combine flowMode="first_last_frame" with non-empty referenceTempKeys (use "ingredients_to_video" when referencing characters/locations).`;

export async function planAutopilotProject(
  db: DatabaseSync,
  req: AutopilotPlanRequest,
  overrideDataDir?: string,
): Promise<AutopilotPlanResponse> {
  const t0 = Date.now();
  const existing =
    req.mode === 'next_episode' && req.existingSeriesId
      ? loadExistingSeriesContext(db, req.existingSeriesId, overrideDataDir)
      : null;

  const adapter = new DualGoogleAiAdapter(overrideDataDir);
  if (adapter.getCredentialStatus().hasGeminiApiKey) {
    const prompt = buildGeminiPlanningPrompt(req, existing);
    const live = await adapter.generateJsonLive<Record<string, unknown>>({
      prompt,
      systemInstruction: AUTOPILOT_SYSTEM_INSTRUCTION,
      temperature: 0.75,
    });

    if (live.ok && live.data && typeof live.data === 'object') {
      const plan = normalizePlanPayload(live.data, req, existing, {
        modeUsed: 'live_gemini',
        modelUsed: live.modelUsed ?? 'gemini-3.8-flash',
      });
      recordAiAssistLog(db, {
        feature: 'autopilot_plan',
        mode: 'live_gemini',
        entityType: 'series',
        entityId: existing?.seriesId ?? 'new_series',
        inputSummary: `mode=${req.mode}, case=${req.caseId}, shots=${req.shotCount}, topic=${req.topic.slice(0, 80)}`,
        outputSummary: `model=${plan.modelUsed}, shots=${plan.shots.length}, chars=${plan.characters.length}, leaks=${plan.jargonLeaks.length}`,
        latencyMs: Date.now() - t0,
        estimatedCostUsd: 0.005,
      });
      return plan;
    }

    const warning = `Gemini Live API chưa phản hồi thành công (${live.error ?? 'unknown error'}). Hệ thống đã tự chuyển sang Smart Offline Synthesizer để bạn biên tập ngay.`;
    const offlinePlan = synthesizeOfflinePlan(req, existing, warning);
    recordAiAssistLog(db, {
      feature: 'autopilot_plan',
      mode: 'dry_run',
      entityType: 'series',
      entityId: existing?.seriesId ?? 'new_series',
      inputSummary: `mode=${req.mode}, topic=${req.topic.slice(0, 80)}`,
      outputSummary: `fallback_offline (${live.error?.slice(0, 120) ?? 'err'}), shots=${offlinePlan.shots.length}`,
      latencyMs: Date.now() - t0,
    });
    return offlinePlan;
  }

  const offlinePlan = synthesizeOfflinePlan(req, existing);
  recordAiAssistLog(db, {
    feature: 'autopilot_plan',
    mode: 'dry_run',
    entityType: 'series',
    entityId: existing?.seriesId ?? 'new_series',
    inputSummary: `mode=${req.mode}, case=${req.caseId}, shots=${req.shotCount}, topic=${req.topic.slice(0, 80)}`,
    outputSummary: `smart_offline shots=${offlinePlan.shots.length}, chars=${offlinePlan.characters.length}, leaks=${offlinePlan.jargonLeaks.length}`,
    latencyMs: Date.now() - t0,
  });
  return offlinePlan;
}

function buildGeminiPlanningPrompt(
  req: AutopilotPlanRequest,
  existing: ExistingSeriesContext | null,
): string {
  const continuationBlock = existing
    ? `\nCONTINUATION CONTEXT (Episode ${existing.nextEpisodeNumber} of "${existing.seriesTitle}"):
- Channel: ${existing.channelName}
- Visual Style Lock: ${existing.styleToken}
- Lighting Lock: ${existing.lightingLock}
- Previous Episode Title: ${existing.prevEpisodeTitle ?? 'N/A'}
- Previous Cliffhanger: ${existing.prevCliffhanger || 'N/A'}
- State[N-1] Ledger JSON: ${JSON.stringify(existing.inheritedStateIn)}
- Post-Mortem Tuning: ${existing.nextEpisodeTuning ? JSON.stringify(existing.nextEpisodeTuning) : 'None'}
- Existing Characters/Assets (REUSE their exact tempKey and existingAssetId): ${JSON.stringify(
        existing.existingCharacters.map((c) => ({
          tempKey: c.tempKey,
          existingAssetId: c.existingAssetId,
          name: c.name,
          assetType: c.assetType,
          roleTag: c.roleTag,
          wardrobeLock: c.wardrobeLock,
        })),
      )}\n`
    : '';

  return `Create a complete Google Flow production package as strict JSON.
Parameters:
- Mode: ${req.mode}
- Topic / Idea: "${req.topic}"
- Production Case: ${req.caseId}
- Aspect Ratio: ${req.aspectRatio}
- Total Duration: ${req.durationSec}s
- Exact Shot Count: ${req.shotCount}
- Mood / Tone: ${req.mood}
- Audio Mode: ${req.audioMode}
- Language: ${req.language}
${req.customNotes ? `- Director Custom Notes: ${req.customNotes}` : ''}
${continuationBlock}
Return a single JSON object with keys:
{
  "channelName": "string (Vietnamese)",
  "seriesTitle": "string (Vietnamese)",
  "episodeTitle": "string (Vietnamese)",
  "episodeNumber": ${existing ? existing.nextEpisodeNumber : 1},
  "caseId": "${req.caseId}",
  "aspectRatio": "${req.aspectRatio}",
  "audioMode": "${req.audioMode}",
  "styleToken": "vivid English cinematic film look",
  "lightingLock": "vivid English lighting grammar",
  "negativePromptGlobal": "clean English negative prompt",
  "hookText": "Vietnamese 3s hook <= 12 words, immediate visual action",
  "thumbnailText": "2-4 UPPERCASE VIETNAMESE WORDS",
  "scriptText": "Complete natural Vietnamese voiceover script",
  "cliffhangerHook": "Compelling Vietnamese cliffhanger",
  "characters": [
    {
      "tempKey": "char_1",
      "name": "Vietnamese name",
      "assetType": "character | location | prop | product_plate",
      "roleTag": "Vietnamese role badge",
      "promptToken": "English visual identity lock",
      "imagePrompt": "Clean English portrait/reference image prompt (no pricing/model strings)",
      "wardrobeLock": "Vietnamese/English wardrobe lock"
    }
  ],
  "shots": [
    {
      "shotCode": "E01-SH01",
      "title": "Vietnamese beat title",
      "vietnameseNarration": "Vietnamese voiceover line for this shot",
      "subject": "English subject description",
      "action": "English action description",
      "environment": "English environment description",
      "cameraMovement": "static | pan_left | pan_right | tilt_up | tilt_down | dolly_in | dolly_out | orbit_slow | handheld_micro | zoom_in | zoom_out",
      "lighting": "English lighting description",
      "flowMode": "ingredients_to_video | text_to_video | first_last_frame | extend_video | flow_camera_controls",
      "durationSec": 6,
      "audioMode": "${req.audioMode}",
      "referenceTempKeys": ["char_1"],
      "compiledPrompt": "Complete vivid natural English Google Flow prompt with ZERO raw enum names or code tokens"
    }
  ],
  "stateOutDraft": {
    "episodeNumber": ${existing ? existing.nextEpisodeNumber : 1},
    "worldStateSummary": "Vietnamese summary",
    "characters": [{"name":"...","location":"...","wardrobe":"...","physicalCondition":"...","emotionalArc":"...","propsHeld":[]}],
    "activePlotThreads": [{"id":"pt_1","summary":"...","status":"escalated"}],
    "continuityFacts": ["..."],
    "cliffhangerHook": "..."
  }
}`;
}

// ============================================================================
// 2. POST /api/ai/autopilot/external-prompt
// ============================================================================

export function buildExternalAiMetaPrompt(
  req: AutopilotExternalPromptRequest,
  db?: DatabaseSync,
  overrideDataDir?: string,
): AutopilotExternalPromptResponse {
  const existing =
    db && req.mode === 'next_episode' && req.existingSeriesId
      ? loadExistingSeriesContext(db, req.existingSeriesId, overrideDataDir)
      : null;

  const promptText = `Bạn là Đạo diễn Kịch bản Tiếng Việt kết hợp Đạo diễn Hình ảnh Google Flow (Veo 3.1 / Gemini Omni 1.2).
Hãy suy nghĩ và trả về DUY NHẤT 1 khối JSON hợp lệ (không giải thích dài dòng bên ngoài) cho dự án video sau:

- Chế độ: ${req.mode === 'next_episode' ? `Tập tiếp theo (Tập ${existing?.nextEpisodeNumber ?? 2})` : 'Tạo Series / Phim mới từ đầu'}
- Chủ đề / Ý tưởng: ${req.topic}
- Case sản xuất: ${req.caseId} | Khung hình: ${req.aspectRatio} | Thời lượng: ${req.durationSec}s | Số cảnh: ${req.shotCount}
- Tông cảm xúc: ${req.mood} | Âm thanh: ${req.audioMode} | Ngôn ngữ kịch bản: ${req.language}
${req.customNotes ? `- Ghi chú đạo diễn: ${req.customNotes}\n` : ''}${
    existing
      ? `- Mạch truyện tập trước (${existing.seriesTitle}): ${existing.inheritedStateIn.worldStateSummary}\n- Cliffhanger tập trước: ${existing.prevCliffhanger}\n- Nhân vật có sẵn (giữ nguyên tempKey): ${existing.existingCharacters
          .map((c) => `${c.tempKey} (${c.name} - ${c.roleTag})`)
          .join(', ')}\n`
      : ''
  }
QUY TẮC BẮT BUỘC:
1. Toàn bộ kịch bản, tiêu đề, lời bình tiếng Việt phải tự nhiên, cuốn hút; Hook 3s <= 12 từ hành động trực diện (KHÔNG chào "Xin chào"); chữ Thumbnail 2–4 từ IN HOA.
2. Toàn bộ prompt hình ảnh (compiledPrompt, imagePrompt) phải viết bằng TIẾNG ANH ĐIỆN ẢNH TỰ NHIÊN cho Google Flow.
3. TUYỆT ĐỐI KHÔNG chứa từ khóa code trong compiledPrompt như: dolly_in, tilt_down, pan_left, voiceover_first, TTS track, product_plate, Model: nano-banana, $0.0336/1K, hay dấu hai chấm liền "..".
4. Nếu âm thanh là voiceover_first, kết thúc mỗi compiledPrompt bằng "Natural ambient environmental sound effects only, no spoken dialogue or lip movement."

CẤU TRÚC JSON BẮT BUỘC:
\`\`\`json
{
  "channelName": "Tên kênh tiếng Việt",
  "seriesTitle": "Tên series tiếng Việt",
  "episodeTitle": "Tên tập phim tiếng Việt",
  "episodeNumber": ${existing ? existing.nextEpisodeNumber : 1},
  "caseId": "${req.caseId}",
  "aspectRatio": "${req.aspectRatio}",
  "audioMode": "${req.audioMode}",
  "styleToken": "35mm cinematic realism ...",
  "lightingLock": "Warm practical lamps contrasting ...",
  "negativePromptGlobal": "watermark, blurry, distorted text, morphing fingers",
  "hookText": "Câu hook 3 giây <= 12 từ",
  "thumbnailText": "2-4 TỪ IN HOA",
  "scriptText": "Kịch bản lời bình tiếng Việt hoàn chỉnh",
  "cliffhangerHook": "Cú chốt giữ chân tập sau",
  "characters": [
    {
      "tempKey": "char_1",
      "name": "Tên nhân vật / bối cảnh",
      "assetType": "character",
      "roleTag": "VAI TRÒ",
      "promptToken": "English visual description",
      "imagePrompt": "Clean photorealistic English reference portrait prompt",
      "wardrobeLock": "Mô tả trang phục cố định"
    }
  ],
  "shots": [
    {
      "shotCode": "E01-SH01",
      "title": "Tên cảnh tiếng Việt",
      "vietnameseNarration": "Lời bình tiếng Việt khớp cảnh này",
      "subject": "English visual subject",
      "action": "English visual action",
      "environment": "English setting",
      "cameraMovement": "dolly_in",
      "lighting": "English lighting",
      "flowMode": "ingredients_to_video",
      "durationSec": ${Math.max(4, Math.min(8, Math.round(req.durationSec / Math.max(3, req.shotCount))))},
      "audioMode": "${req.audioMode}",
      "referenceTempKeys": ["char_1"],
      "compiledPrompt": "Complete vivid natural cinematic English prompt for Google Flow."
    }
  ],
  "stateOutDraft": {
    "episodeNumber": ${existing ? existing.nextEpisodeNumber : 1},
    "worldStateSummary": "Tóm tắt trạng thái cuối tập",
    "characters": [],
    "activePlotThreads": [{"id": "pt_1", "summary": "Tuyến truyện đang mở", "status": "escalated"}],
    "continuityFacts": ["Chi tiết cần nhớ cho tập sau"],
    "cliffhangerHook": "Cú chốt cuối tập"
  }
}
\`\`\``;

  return {
    promptText,
    instructions:
      'Copy prompt trên dán vào ChatGPT / Gemini Web / Claude Web → Copy nguyên phần JSON kết quả → Dán vào ô "Dán JSON AI → Nạp trọn bộ" ở đây.',
    expectedRootKeys: [
      'channelName',
      'seriesTitle',
      'episodeTitle',
      'hookText',
      'thumbnailText',
      'scriptText',
      'characters',
      'shots',
      'stateOutDraft',
    ],
  };
}

// ============================================================================
// 3. POST /api/ai/autopilot/parse-import
// ============================================================================

function extractJsonFromLooseText(rawText: string): Record<string, unknown> {
  const candidates: string[] = [];
  const trimmed = rawText.trim();

  // 1. Check fenced ```json ... ``` blocks first
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(trimmed)) !== null) {
    if (match[1]?.trim()) candidates.push(match[1].trim());
  }
  candidates.push(trimmed);

  for (const candidate of candidates) {
    // Locate balanced outermost `{ ... }`
    const start = candidate.indexOf('{');
    if (start === -1) continue;

    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let i = start; i < candidate.length; i++) {
      const ch = candidate[i]!;
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }

    const slice = end !== -1 ? candidate.slice(start, end + 1) : candidate.slice(start);
    const cleaned = slice.replace(/,\s*([}\]])/g, '$1');
    try {
      const parsed = JSON.parse(cleaned);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try next candidate
    }
  }

  throw new Error(
    'Không tìm thấy đối tượng JSON hợp lệ trong văn bản đã dán. Vui lòng copy đầy đủ khối {...} từ ChatGPT / Gemini Web.',
  );
}

export function parseAndImportExternalPlan(
  db: DatabaseSync,
  req: AutopilotParseImportRequest,
  overrideDataDir?: string,
): AutopilotPlanResponse {
  const t0 = Date.now();
  const parsedObj = extractJsonFromLooseText(req.rawText);
  const fallbackReq = req.fallbackRequest ?? {};
  const existing =
    fallbackReq.mode === 'next_episode' && fallbackReq.existingSeriesId
      ? loadExistingSeriesContext(db, fallbackReq.existingSeriesId, overrideDataDir)
      : null;

  const plan = normalizePlanPayload(parsedObj, fallbackReq, existing, {
    modeUsed: 'smart_offline',
    modelUsed: 'external-ai-json-import',
  });

  recordAiAssistLog(db, {
    feature: 'autopilot_parse_import',
    mode: 'dry_run',
    entityType: 'series',
    entityId: existing?.seriesId ?? 'external_import',
    inputSummary: `rawLen=${req.rawText.length}`,
    outputSummary: `imported shots=${plan.shots.length}, chars=${plan.characters.length}, leaks=${plan.jargonLeaks.length}`,
    latencyMs: Date.now() - t0,
  });

  return plan;
}

// ============================================================================
// 4. POST /api/ai/autopilot/rewrite-shot
// ============================================================================

export async function rewriteAutopilotShot(
  db: DatabaseSync,
  req: AutopilotRewriteShotRequest,
  overrideDataDir?: string,
): Promise<AutopilotRewriteShotResponse> {
  const t0 = Date.now();
  const adapter = new DualGoogleAiAdapter(overrideDataDir);
  const productPlateLocked = req.caseId === 'C3';

  if (adapter.getCredentialStatus().hasGeminiApiKey) {
    const prompt = `Rewrite this single Google Flow shot according to the director's instruction.
Director Instruction: "${req.instruction}"
Case: ${req.caseId} | Aspect Ratio: ${req.aspectRatio}
Style Token: ${req.styleToken ?? '35mm cinematic realism'}
Lighting Lock: ${req.lightingLock ?? 'dramatic cinematic lighting'}
Characters: ${JSON.stringify((req.characters ?? []).map((c) => ({ tempKey: c.tempKey, name: c.name, roleTag: c.roleTag })))}
Current Shot JSON: ${JSON.stringify(req.shot)}

Return ONLY strict JSON with keys:
{
  "title": "Vietnamese shot title",
  "vietnameseNarration": "Updated Vietnamese narration matching the feedback",
  "subject": "Updated vivid English subject",
  "action": "Updated vivid English action",
  "environment": "Updated vivid English environment",
  "cameraMovement": "static | pan_left | pan_right | tilt_up | tilt_down | dolly_in | dolly_out | orbit_slow | handheld_micro | zoom_in | zoom_out",
  "lighting": "Updated vivid English lighting",
  "compiledPrompt": "Complete vivid natural English Google Flow prompt with ZERO raw enum names or code tokens"
}`;

    const live = await adapter.generateJsonLive<Record<string, unknown>>({
      prompt,
      systemInstruction: AUTOPILOT_SYSTEM_INSTRUCTION,
      temperature: 0.7,
    });

    if (live.ok && live.data && typeof live.data === 'object') {
      const d = live.data;
      let cameraMovement = normalizeCamera(d.cameraMovement, req.shot.cameraMovement);
      if (productPlateLocked && cameraMovement === 'orbit_360_rapid') {
        cameraMovement = 'dolly_in';
      }
      const subject = sanitizeFlowPrompt(String(d.subject ?? req.shot.subject)).replace(/\.$/, '');
      const action = sanitizeFlowPrompt(String(d.action ?? req.shot.action)).replace(/\.$/, '');
      const environment = sanitizeFlowPrompt(
        String(d.environment ?? req.shot.environment),
      ).replace(/\.$/, '');
      const lighting = sanitizeFlowPrompt(
        String(d.lighting ?? req.shot.lighting),
      ).replace(/\.$/, '');

      const rawCompiled = String(d.compiledPrompt ?? '').trim();
      const compiledPrompt =
        rawCompiled.length >= 24
          ? sanitizeFlowPrompt(rawCompiled)
          : compileCleanFlowPrompt({
              aspectRatio: req.aspectRatio,
              cameraMovement,
              subject,
              action,
              environment,
              lighting,
              styleToken: req.styleToken,
              audioMode: req.shot.audioMode,
              productPlateLocked,
              centerSafeFraming: true,
            });

      const updatedShot: AutopilotShotDraft = {
        ...req.shot,
        title: String(d.title ?? req.shot.title).trim(),
        vietnameseNarration: String(
          d.vietnameseNarration ?? req.shot.vietnameseNarration,
        ).trim(),
        subject: subject || req.shot.subject,
        action: action || req.shot.action,
        environment,
        cameraMovement,
        lighting: lighting || req.shot.lighting,
        compiledPrompt,
      };
      const jargonLeaks = findPromptJargonLeaks(updatedShot.compiledPrompt);

      recordAiAssistLog(db, {
        feature: 'autopilot_rewrite_shot',
        mode: 'live_gemini',
        entityType: 'shot',
        entityId: req.shot.shotCode,
        inputSummary: req.instruction.slice(0, 180),
        outputSummary: `model=${live.modelUsed}, leaks=${jargonLeaks.length}`,
        latencyMs: Date.now() - t0,
        estimatedCostUsd: 0.002,
      });

      return {
        modeUsed: 'live_gemini',
        modelUsed: live.modelUsed ?? 'gemini-3.8-flash',
        shot: updatedShot,
        jargonLeaks,
      };
    }

    const offline = rewriteShotOffline(
      req,
      `Gemini Live API chưa phản hồi (${live.error ?? 'error'}) — đã viết lại bằng Smart Offline Cinematographer.`,
    );
    recordAiAssistLog(db, {
      feature: 'autopilot_rewrite_shot',
      mode: 'dry_run',
      entityType: 'shot',
      entityId: req.shot.shotCode,
      inputSummary: req.instruction.slice(0, 180),
      outputSummary: `fallback_offline leaks=${offline.jargonLeaks.length}`,
      latencyMs: Date.now() - t0,
    });
    return offline;
  }

  const offline = rewriteShotOffline(req);
  recordAiAssistLog(db, {
    feature: 'autopilot_rewrite_shot',
    mode: 'dry_run',
    entityType: 'shot',
    entityId: req.shot.shotCode,
    inputSummary: req.instruction.slice(0, 180),
    outputSummary: `smart_offline leaks=${offline.jargonLeaks.length}`,
    latencyMs: Date.now() - t0,
  });
  return offline;
}

function rewriteShotOffline(
  req: AutopilotRewriteShotRequest,
  warning?: string,
): AutopilotRewriteShotResponse {
  const inst = req.instruction.normalize('NFC').trim();
  const lower = inst.toLowerCase();
  const productPlateLocked = req.caseId === 'C3';

  let cameraMovement: CameraMovement = req.shot.cameraMovement;
  let framing: string | undefined;
  let subject = req.shot.subject;
  let action = req.shot.action;
  let environment = req.shot.environment;
  let lighting = req.shot.lighting;
  let narration = req.shot.vietnameseNarration;

  if (/(cận mặt|cận cảnh|close[\s-]?up|ánh mắt|biểu cảm|zoom vào)/i.test(lower)) {
    framing = `${req.aspectRatio === '16:9' ? 'Widescreen 16:9' : 'Vertical 9:16'} tight emotional close-up frame`;
    cameraMovement = 'dolly_in';
    action = `${action}, focusing intently on subtle micro-expressions and intense gaze`;
  } else if (/(toàn cảnh|wide|rộng hơn|bao quát|không gian)/i.test(lower)) {
    framing = `${req.aspectRatio === '16:9' ? 'Widescreen 16:9' : 'Vertical 9:16'} sweeping wide cinematic frame`;
    cameraMovement = 'dolly_out';
  }

  if (/(căng thẳng|kịch tính|gay cấn|cao trào|dramatic|intense|tense)/i.test(lower)) {
    if (!framing) cameraMovement = 'handheld_micro';
    lighting = 'high-contrast chiaroscuro rim lighting with deep dramatic shadows';
    action = `${action} under heightened dramatic tension and held breath`;
  } else if (/(lãng mạn|ấm áp|dịu dàng|nhẹ nhàng|romantic|warm|soft)/i.test(lower)) {
    cameraMovement = 'orbit_slow';
    lighting = 'warm golden hour practical glow with dreamy shallow bokeh highlights';
    action = `${action} with tender unhurried intimacy`;
  }

  if (/(mưa|bão|đêm mưa|rain|storm)/i.test(lower)) {
    environment = environment
      ? `${environment}, heavy glistening rain streaking across reflective glass surfaces`
      : 'rain-drenched night setting with shimmering reflections on glass and stone';
  } else if (/(nắng|bình minh|hoàng hôn|golden|sunlight)/i.test(lower)) {
    lighting = 'rich golden hour sunbeams casting warm luminous edge light';
  }

  if (/(chậm|slow|tĩnh|đứng yên)/i.test(lower)) {
    cameraMovement = productPlateLocked ? 'static' : 'dolly_in';
    action = `${action}, paced in deliberate cinematic slow motion`;
  } else if (/(nhanh|hành động|gấp gáp|đuổi|fast|dynamic)/i.test(lower) && !productPlateLocked) {
    cameraMovement = 'handheld_micro';
    action = `${action} with urgent kinetic momentum`;
  }

  // Check if user mentioned a specific character from the cast
  const matchedChar = (req.characters ?? []).find((c) =>
    lower.includes(c.name.toLowerCase()) ||
    c.roleTag
      .toLowerCase()
      .split(/[·,\s]+/)
      .some((tok) => tok.length >= 3 && lower.includes(tok)),
  );
  if (matchedChar && !subject.toLowerCase().includes(matchedChar.name.toLowerCase())) {
    subject = matchedChar.promptToken || matchedChar.name;
  }

  if (productPlateLocked && cameraMovement === 'orbit_360_rapid') {
    cameraMovement = 'dolly_in';
  }

  const instSummary = inst.slice(0, 120);
  narration = narration
    ? `${narration.replace(/[.]+$/, '')} — nhấn mạnh sắc thái: ${instSummary}.`
    : `${req.shot.title}: ${instSummary}.`;

  const compiledPrompt = compileCleanFlowPrompt({
    aspectRatio: req.aspectRatio,
    framing,
    cameraMovement,
    subject,
    action,
    environment,
    lighting,
    styleToken: req.styleToken || '35mm cinematic film realism, crisp shallow depth of field',
    audioMode: req.shot.audioMode,
    productPlateLocked,
    centerSafeFraming: true,
  });

  const updatedShot: AutopilotShotDraft = {
    ...req.shot,
    vietnameseNarration: narration,
    subject: sanitizeFlowPrompt(subject).replace(/\.$/, ''),
    action: sanitizeFlowPrompt(action).replace(/\.$/, ''),
    environment: sanitizeFlowPrompt(environment).replace(/\.$/, ''),
    cameraMovement,
    lighting: sanitizeFlowPrompt(lighting).replace(/\.$/, ''),
    compiledPrompt,
  };

  return {
    modeUsed: 'smart_offline',
    modelUsed: 'smart-offline-cinematographer-v2',
    ...(warning ? { warning } : {}),
    shot: updatedShot,
    jargonLeaks: findPromptJargonLeaks(updatedShot.compiledPrompt),
  };
}

// ============================================================================
// 5. POST /api/ai/autopilot/generate-image
// ============================================================================

export async function generateAutopilotCharacterImage(
  db: DatabaseSync,
  req: AutopilotGenerateImageRequest,
  overrideDataDir?: string,
): Promise<AutopilotGenerateImageResponse> {
  const t0 = Date.now();
  const cleanCopyPrompt = sanitizeFlowPrompt(req.prompt);
  const adapter = new DualGoogleAiAdapter(overrideDataDir);

  if (!adapter.getCredentialStatus().hasGeminiApiKey) {
    recordAiAssistLog(db, {
      feature: 'autopilot_generate_image',
      mode: 'dry_run',
      entityType: 'character_draft',
      entityId: req.tempKey,
      inputSummary: `${req.name}: ${cleanCopyPrompt.slice(0, 140)}`,
      outputSummary: 'live_only_required (missing GEMINI_API_KEY)',
      latencyMs: Date.now() - t0,
    });

    return {
      ok: false,
      liveOnlyRequired: true,
      modeUsed: 'live_only_required',
      modelUsed: null,
      tempKey: req.tempKey,
      imageUrl: null,
      tempImagePath: null,
      cleanCopyPrompt,
      notice:
        'Chưa cấu hình GEMINI_API_KEY trong /settings để sinh ảnh tự động bằng Nano Banana (gemini-3.1-flash-image). Bạn có thể bấm "Tải ảnh nhân vật" từ máy tính hoặc copy prompt sạch bên dưới sang công cụ ảnh.',
    };
  }

  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const draftsDir = path.join(artifactsDir, 'autopilot-drafts');
  fs.mkdirSync(draftsDir, { recursive: true });
  const filename = `${sanitizeSlug(req.tempKey, 'char')}_${Date.now()}_${crypto.randomUUID().slice(0, 6)}.png`;
  const outPath = assertSafePathWithin(draftsDir, path.join(draftsDir, filename));

  const res = await adapter.generateImageLive({
    prompt: cleanCopyPrompt,
    aspectRatio: req.aspectRatio,
    outputPath: outPath,
    modelId: req.modelId,
  });

  if (!res.ok || !res.filePath) {
    recordAiAssistLog(db, {
      feature: 'autopilot_generate_image',
      mode: 'live_gemini',
      entityType: 'character_draft',
      entityId: req.tempKey,
      inputSummary: `${req.name}: ${cleanCopyPrompt.slice(0, 140)}`,
      outputSummary: `failed: ${res.error ?? 'unknown'}`,
      latencyMs: Date.now() - t0,
    });

    return {
      ok: false,
      liveOnlyRequired: false,
      modeUsed: 'live_only_required',
      modelUsed: null,
      tempKey: req.tempKey,
      imageUrl: null,
      tempImagePath: null,
      cleanCopyPrompt,
      notice: `Không thể sinh ảnh trực tiếp qua Gemini Image API (${res.error ?? 'error'}). Bạn có thể tải ảnh từ máy hoặc dùng prompt sạch để sinh ngoài.`,
      error: res.error ?? undefined,
    };
  }

  const imageUrl = toArtifactUrl(artifactsDir, res.filePath);
  recordAiAssistLog(db, {
    feature: 'autopilot_generate_image',
    mode: 'live_gemini',
    entityType: 'character_draft',
    entityId: req.tempKey,
    inputSummary: `${req.name}: ${cleanCopyPrompt.slice(0, 140)}`,
    outputSummary: `ok model=${res.modelUsed}`,
    latencyMs: Date.now() - t0,
    estimatedCostUsd: 0.067,
  });

  return {
    ok: true,
    liveOnlyRequired: false,
    modeUsed: 'live_gemini_image',
    modelUsed: res.modelUsed,
    tempKey: req.tempKey,
    imageUrl,
    tempImagePath: res.filePath,
    cleanCopyPrompt,
    notice: `Đã sinh ảnh nhân vật "${req.name}" bằng ${res.modelUsed}.`,
  };
}

// ============================================================================
// 6. POST /api/ai/autopilot/commit
// ============================================================================

export interface CommitAutopilotOptions {
  overrideDataDir?: string;
  sseHub?: RunSseHub;
  runner?: WorkflowRunner;
}

function mapShotRowToDomain(row: Record<string, unknown>, artifactsDir?: string): Shot {
  const startFramePath = row.start_frame_path ? String(row.start_frame_path) : null;
  const endFramePath = row.end_frame_path ? String(row.end_frame_path) : null;
  return {
    id: String(row.id),
    sceneId: String(row.scene_id),
    episodeId: String(row.episode_id),
    shotCode: String(row.shot_code),
    shotIndex: Number(row.shot_index),
    operationMode: String(row.operation_mode) as Shot['operationMode'],
    modelId: String(row.model_id) as Shot['modelId'],
    aspectRatio: String(row.aspect_ratio) as AspectRatio,
    resolution: String(row.resolution) as Shot['resolution'],
    durationSec: Number(row.duration_sec),
    audioMode: String(row.audio_mode) as AudioMode,
    cameraMovement: String(row.camera_movement) as CameraMovement,
    referenceAssetIds: safeJson<string[]>(row.reference_asset_ids_json, []),
    startFramePath,
    endFramePath,
    startFrameUrl: artifactsDir ? toArtifactUrlIfWithin(artifactsDir, startFramePath) : null,
    endFrameUrl: artifactsDir ? toArtifactUrlIfWithin(artifactsDir, endFramePath) : null,
    narrationVi: String(row.narration_vi ?? ''),
    subtitleText: String(row.subtitle_text ?? ''),
    transitionType: (String(row.transition_type ?? 'cut') as Shot['transitionType']) || 'cut',
    branchRole: (String(row.branch_role ?? 'main') as Shot['branchRole']) || 'main',
    extendStepCount: Number(row.extend_step_count ?? 0),
    centerSafeFraming: Boolean(row.center_safe_framing ?? 1),
    productPlateLocked: Boolean(row.product_plate_locked ?? 0),
    promptDna: safeJson<ShotPromptDna>(row.prompt_dna_json, {
      subject: '',
      action: '',
      environment: '',
      camera: 'dolly_in',
      lighting: '',
      styleToken: '',
      audioDirective: '',
      negativePrompt: '',
      compiledPrompt: '',
      compiledAt: '',
    }),
    status: String(row.status) as Shot['status'],
    selectedTakeId: row.selected_take_id ? String(row.selected_take_id) : null,
    estimatedCostUsd: Number(row.estimated_cost_usd ?? 0),
    createdAt: String(row.created_at),
  };
}

function promoteDraftImageIfValid(
  artifactsDir: string,
  bibleId: string,
  assetId: string,
  tempImagePath?: string,
): { filePath: string; previewUrl: string } | null {
  if (!tempImagePath || !tempImagePath.trim()) return null;
  const draftsRoot = path.join(artifactsDir, 'autopilot-drafts');
  const bibleRoot = path.join(artifactsDir, 'bible');

  // Allow either newly generated draft inside `autopilot-drafts/` OR already-stored file inside `bible/`
  let safeSrc: string | null = null;
  try {
    safeSrc = assertSafePathWithin(draftsRoot, tempImagePath);
  } catch {
    try {
      const existingInBible = assertSafePathWithin(bibleRoot, tempImagePath);
      if (fs.existsSync(existingInBible)) {
        return {
          filePath: existingInBible,
          previewUrl: toArtifactUrl(artifactsDir, existingInBible),
        };
      }
    } catch {
      throw new Error(
        `Security error: tempImagePath "${tempImagePath}" must reside inside autopilot-drafts or bible artifacts directory.`,
      );
    }
  }

  if (!safeSrc || !fs.existsSync(safeSrc)) return null;

  const destDir = path.join(bibleRoot, sanitizeSlug(bibleId));
  fs.mkdirSync(destDir, { recursive: true });
  const ext = path.extname(safeSrc) || '.png';
  const destPath = assertSafePathWithin(
    destDir,
    path.join(destDir, `${sanitizeSlug(assetId)}_${Date.now()}${ext}`),
  );
  try {
    fs.renameSync(safeSrc, destPath);
  } catch {
    fs.copyFileSync(safeSrc, destPath);
    try {
      fs.unlinkSync(safeSrc);
    } catch {
      // ignore cleanup error
    }
  }
  return {
    filePath: destPath,
    previewUrl: toArtifactUrl(artifactsDir, destPath),
  };
}

export async function commitAutopilotProject(
  db: DatabaseSync,
  req: AutopilotCommitRequest,
  opts: CommitAutopilotOptions = {},
): Promise<AutopilotCommitResponse> {
  const t0 = Date.now();
  const { artifactsDir } = resolveDataPaths(opts.overrideDataDir);
  const sseHub = opts.sseHub ?? globalSseHub;
  const now = new Date().toISOString();

  let channelId = '';
  let bibleId = '';
  let seriesId = '';
  let episodeId = '';
  let workflowId = '';
  const assetIdByTempKey: Record<string, string> = {};

  withTransaction(db, () => {
    // 1. Resolve or create Channel
    const existingSeriesRow = req.existingSeriesId
      ? (db.prepare('SELECT * FROM series WHERE id = ?').get(req.existingSeriesId) as
          | Record<string, unknown>
          | undefined)
      : undefined;

    const requestedChannelId =
      req.existingChannelId ??
      (existingSeriesRow ? String(existingSeriesRow.channel_id) : undefined);

    const existingChannel = requestedChannelId
      ? (db.prepare('SELECT id FROM channels WHERE id = ?').get(requestedChannelId) as
          | { id: string }
          | undefined)
      : undefined;

    if (existingChannel) {
      channelId = existingChannel.id;
    } else {
      channelId = `ch_${crypto.randomUUID().slice(0, 8)}`;
      const slug = `${sanitizeSlug(req.channelName, 'channel').toLowerCase()}-${channelId.slice(-4)}`;
      const targetPlatform = req.aspectRatio === '16:9' ? 'youtube_long' : 'youtube_shorts';
      db.prepare(
        `INSERT INTO channels (
          id, name, slug, niche, language, default_aspect_ratio, default_case_id,
          target_platform, weekly_cadence_target, style_manifesto, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 3, ?, ?, ?)`,
      ).run(
        channelId,
        req.channelName.trim(),
        slug,
        req.niche.trim() || 'serialized_drama',
        req.language || 'vi-VN',
        req.aspectRatio,
        req.caseId,
        targetPlatform,
        sanitizeFlowPrompt(req.styleToken),
        now,
        now,
      );

      db.prepare(
        `INSERT INTO platform_accounts (
          id, channel_id, platform, handle, region_code, language_code,
          auth_mode, account_ref, connected, created_at
        ) VALUES (?, ?, ?, ?, 'VN', ?, 'manual_kit', ?, 0, ?)`,
      ).run(
        `acc_${channelId.slice(3)}_main`,
        channelId,
        targetPlatform,
        `@${slug}`,
        req.language || 'vi-VN',
        slug,
        now,
      );
    }

    // 2. Resolve or create Visual Bible
    const requestedBibleId =
      req.existingBibleId ??
      (existingSeriesRow?.bible_id ? String(existingSeriesRow.bible_id) : undefined);

    const existingBible = requestedBibleId
      ? (db.prepare('SELECT id FROM visual_bibles WHERE id = ?').get(requestedBibleId) as
          | { id: string }
          | undefined)
      : req.mode === 'next_episode'
        ? (db
            .prepare('SELECT id FROM visual_bibles WHERE channel_id = ? ORDER BY created_at ASC LIMIT 1')
            .get(channelId) as { id: string } | undefined)
        : undefined;

    if (existingBible) {
      bibleId = existingBible.id;
      // Non-destructive update on `next_episode`: only update non-empty fields, never wipe locks
      const nextStyle = sanitizeFlowPrompt(req.styleToken);
      const nextLighting = sanitizeFlowPrompt(req.lightingLock);
      const nextNeg = req.negativePromptGlobal.trim();
      db.prepare(
        `UPDATE visual_bibles
         SET style_token = CASE WHEN ? != '' THEN ? ELSE style_token END,
             lighting_lock = CASE WHEN ? != '' THEN ? ELSE lighting_lock END,
             negative_prompt_global = CASE WHEN ? != '' THEN ? ELSE negative_prompt_global END,
             updated_at = ?
         WHERE id = ?`,
      ).run(nextStyle, nextStyle, nextLighting, nextLighting, nextNeg, nextNeg, now, bibleId);
    } else {
      bibleId = `bible_${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO visual_bibles (
          id, channel_id, name, style_token, lighting_lock, color_palette_json,
          lens_grammar, audio_theme, negative_prompt_global, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, '[]', '35mm cinematic, shallow depth of field', '', ?, ?, ?)`,
      ).run(
        bibleId,
        channelId,
        `Visual Bible — ${req.seriesTitle.trim()}`,
        sanitizeFlowPrompt(req.styleToken),
        sanitizeFlowPrompt(req.lightingLock),
        req.negativePromptGlobal,
        now,
        now,
      );
    }

    // 3. Create / update Bible Assets non-destructively and promote validated draft images
    const insertAsset = db.prepare(
      `INSERT INTO bible_assets (
        id, bible_id, asset_type, name, role_tag, prompt_token,
        file_path, preview_url, grid_layout, parent_asset_id, lock_metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'none', NULL, ?, ?)`,
    );

    for (const char of req.characters) {
      const existingAsset = char.existingAssetId
        ? (db.prepare('SELECT * FROM bible_assets WHERE id = ?').get(char.existingAssetId) as
            | Record<string, unknown>
            | undefined)
        : undefined;

      const cleanPromptToken = sanitizeFlowPrompt(char.promptToken || char.imagePrompt || char.name);

      if (existingAsset) {
        const assetId = String(existingAsset.id);
        assetIdByTempKey[char.tempKey] = assetId;
        const promoted = promoteDraftImageIfValid(artifactsDir, bibleId, assetId, char.tempImagePath);
        const prevMeta = safeJson<Record<string, unknown>>(existingAsset.lock_metadata_json, {
          colorHexes: [],
          packagingLocked: false,
        });
        const mergedMeta = {
          ...prevMeta,
          ...(char.wardrobeLock ? { wardrobeLock: char.wardrobeLock } : {}),
          packagingLocked:
            Boolean(prevMeta.packagingLocked) || char.assetType === 'product_plate',
        };
        const existingFp = String(existingAsset.file_path ?? '');
        const existingPreview = String(existingAsset.preview_url ?? '');
        const nextFp = promoted ? promoted.filePath : existingFp;
        const nextPreview = promoted ? promoted.previewUrl : existingPreview;
        const nextPromptToken =
          req.mode === 'next_episode' && String(existingAsset.prompt_token ?? '').trim().length > 0 && !char.promptToken.trim()
            ? String(existingAsset.prompt_token)
            : cleanPromptToken;

        db.prepare(
          `UPDATE bible_assets
           SET name = ?, role_tag = ?, prompt_token = ?, lock_metadata_json = ?,
               file_path = ?, preview_url = ?
           WHERE id = ?`,
        ).run(
          char.name.trim() || String(existingAsset.name ?? ''),
          char.roleTag.trim() || String(existingAsset.role_tag ?? ''),
          nextPromptToken,
          JSON.stringify(mergedMeta),
          nextFp,
          nextPreview,
          assetId,
        );
      } else {
        const assetId = `asset_${crypto.randomUUID().slice(0, 8)}`;
        assetIdByTempKey[char.tempKey] = assetId;
        const promoted = promoteDraftImageIfValid(artifactsDir, bibleId, assetId, char.tempImagePath);
        const lockMeta = {
          colorHexes: [],
          wardrobeLock: char.wardrobeLock,
          packagingLocked: char.assetType === 'product_plate',
        };
        insertAsset.run(
          assetId,
          bibleId,
          char.assetType,
          char.name.trim(),
          char.roleTag.trim(),
          cleanPromptToken,
          promoted?.filePath ?? '',
          promoted?.previewUrl ?? '',
          JSON.stringify(lockMeta),
          now,
        );
      }
    }

    // 4. Resolve or create Series
    if (existingSeriesRow) {
      seriesId = String(existingSeriesRow.id);
      if (!existingSeriesRow.bible_id) {
        db.prepare('UPDATE series SET bible_id = ?, updated_at = ? WHERE id = ?').run(
          bibleId,
          now,
          seriesId,
        );
      }
    } else {
      seriesId = `series_${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO series (
          id, channel_id, bible_id, title, premise, audio_mode, default_case_id,
          aspect_ratio, target_duration_sec, center_safe_framing,
          next_episode_tuning_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)`,
      ).run(
        seriesId,
        channelId,
        bibleId,
        req.seriesTitle.trim(),
        req.scriptText.trim().slice(0, 320),
        req.audioMode,
        req.caseId,
        req.aspectRatio,
        req.durationSec,
        now,
        now,
      );
    }

    // 5. Create Episode (inheriting previous episode's State[N-1] seamlessly!)
    const prevEp = db
      .prepare(
        'SELECT episode_number, state_out_json, state_in_json FROM episodes WHERE series_id = ? ORDER BY episode_number DESC LIMIT 1',
      )
      .get(seriesId) as
      | { episode_number: number; state_out_json: string | null; state_in_json: string }
      | undefined;

    const episodeNumber =
      req.mode === 'next_episode' && prevEp
        ? Math.max(prevEp.episode_number + 1, req.episodeNumber)
        : prevEp
          ? Math.max(prevEp.episode_number + 1, req.episodeNumber)
          : Math.max(1, req.episodeNumber);

    const defaultStateIn: EpisodeStateLedger = {
      episodeNumber: Math.max(0, episodeNumber - 1),
      worldStateSummary: `Khởi tạo tập ${episodeNumber} — ${req.episodeTitle.trim()}`,
      characters: [],
      activePlotThreads: [],
      continuityFacts: [],
      cliffhangerHook: '',
    };

    const stateIn: EpisodeStateLedger =
      req.stateIn ??
      (prevEp?.state_out_json
        ? safeJson<EpisodeStateLedger>(prevEp.state_out_json, defaultStateIn)
        : prevEp?.state_in_json
          ? safeJson<EpisodeStateLedger>(prevEp.state_in_json, defaultStateIn)
          : defaultStateIn);

    const stateOutDraft: EpisodeStateLedger = req.stateOutDraft ?? {
      episodeNumber,
      worldStateSummary: `Hoàn tất tập ${episodeNumber}: ${req.episodeTitle.trim()}`,
      characters: req.characters
        .filter((c) => c.assetType === 'character')
        .map((c) => ({
          name: c.name,
          location: 'Bối cảnh chính',
          wardrobe: c.wardrobeLock ?? 'Trang phục đã khóa',
          physicalCondition: 'Ổn định',
          emotionalArc: `Cao trào tập ${episodeNumber}`,
          propsHeld: [],
        })),
      activePlotThreads: [
        ...(stateIn.activePlotThreads ?? []),
        {
          id: `pt_ep_${episodeNumber}`,
          summary: req.cliffhangerHook || req.episodeTitle,
          status: 'escalated',
        },
      ],
      continuityFacts: [
        ...(stateIn.continuityFacts ?? []),
        `Tập ${episodeNumber} đã chốt ${req.shots.length} cảnh quay Google Flow.`,
      ],
      cliffhangerHook: req.cliffhangerHook,
    };

    episodeId = `ep_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO episodes (
        id, series_id, episode_number, title, hook_text, synopsis, script_text,
        thumbnail_title, status, state_in_json, state_out_json, hook_json,
        anti_slop_report_json, human_audit_log_json, master_video_path, srt_path,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'in_production', ?, ?, NULL, NULL, '[]', NULL, NULL, ?, ?)`,
    ).run(
      episodeId,
      seriesId,
      episodeNumber,
      req.episodeTitle.trim(),
      req.hookText.trim(),
      req.cliffhangerHook.trim() || req.scriptText.trim().slice(0, 220),
      req.scriptText.trim(),
      clampThumbnailWords(req.thumbnailText || req.seriesTitle),
      JSON.stringify(stateIn),
      JSON.stringify(stateOutDraft),
      now,
      now,
    );

    // 6. Create Scene + ALL REAL `shots` rows in SQLite
    const sceneId = `scene_${crypto.randomUUID().slice(0, 10)}`;
    const firstLocationChar = req.characters.find((c) => c.assetType === 'location');
    const locationAssetId = firstLocationChar ? assetIdByTempKey[firstLocationChar.tempKey] ?? null : null;

    db.prepare(
      `INSERT INTO scenes (
        id, episode_id, scene_number, location_asset_id, time_of_day, mood,
        summary, narration_text, duration_sec
      ) VALUES (?, ?, 1, ?, 'cinematic', 'dramatic', ?, ?, ?)`,
    ).run(
      sceneId,
      episodeId,
      locationAssetId,
      req.episodeTitle.trim(),
      req.scriptText.trim(),
      req.durationSec,
    );

    const insertShot = db.prepare(
      `INSERT INTO shots (
        id, scene_id, episode_id, shot_code, shot_index, operation_mode, model_id,
        aspect_ratio, resolution, duration_sec, audio_mode, camera_movement,
        reference_asset_ids_json, start_frame_path, end_frame_path,
        narration_vi, subtitle_text, transition_type, branch_role,
        extend_step_count, center_safe_framing, product_plate_locked, prompt_dna_json, status,
        selected_take_id, estimated_cost_usd, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'google-flow-ui-manual', ?, '720p', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, 'awaiting_flow_bridge', NULL, 0.35, ?)`,
    );

    // Resolve Episode N's Closing Hero Frame for Shot 1 `start_frame_path` chaining (P0-4)
    const inheritedFinalFramePath =
      stateIn.finalFramePath &&
      fs.existsSync(stateIn.finalFramePath) &&
      toArtifactUrlIfWithin(artifactsDir, stateIn.finalFramePath)
        ? stateIn.finalFramePath
        : null;

    req.shots.forEach((s, idx) => {
      const shotId = `shot_${crypto.randomUUID().slice(0, 10)}`;
      const mappedRefIds = Array.from(
        new Set(
          s.referenceTempKeys
            .map((k) => assetIdByTempKey[k])
            .filter((id): id is string => Boolean(id)),
        ),
      ).slice(0, 6);

      const productPlateLocked =
        req.caseId === 'C3' ||
        req.characters.some(
          (c) => c.assetType === 'product_plate' && s.referenceTempKeys.includes(c.tempKey),
        );

      const safeCamera: CameraMovement =
        productPlateLocked && s.cameraMovement === 'orbit_360_rapid'
          ? 'dolly_in'
          : s.cameraMovement;

      // Avoid Veo referenceImages + first_last_frame mutual exclusion
      const safeOpMode: ShotOperationMode =
        s.flowMode === 'first_last_frame' && mappedRefIds.length > 0
          ? 'ingredients_to_video'
          : s.flowMode;

      const cleanCompiled =
        sanitizeFlowPrompt(s.compiledPrompt) ||
        compileCleanFlowPrompt({
          aspectRatio: req.aspectRatio,
          cameraMovement: safeCamera,
          subject: s.subject,
          action: s.action,
          environment: s.environment,
          lighting: s.lighting,
          styleToken: req.styleToken,
          audioMode: s.audioMode,
          productPlateLocked,
          centerSafeFraming: true,
        });

      const promptDna: ShotPromptDna = {
        subject: sanitizeFlowPrompt(s.subject).replace(/\.$/, '') || s.subject,
        action: sanitizeFlowPrompt(s.action).replace(/\.$/, '') || s.action,
        environment: sanitizeFlowPrompt(s.environment).replace(/\.$/, ''),
        camera: safeCamera,
        lighting: sanitizeFlowPrompt(s.lighting).replace(/\.$/, '') || req.lightingLock,
        styleToken: sanitizeFlowPrompt(req.styleToken),
        audioDirective: audioModeToCleanDirection(s.audioMode),
        negativePrompt: req.negativePromptGlobal,
        compiledPrompt: cleanCompiled,
        compiledAt: now,
      };

      const explicitStartFrame =
        s.startFramePath &&
        fs.existsSync(s.startFramePath) &&
        toArtifactUrlIfWithin(artifactsDir, s.startFramePath)
          ? s.startFramePath
          : null;
      const resolvedStartFramePath =
        explicitStartFrame ?? (idx === 0 ? inheritedFinalFramePath : null);
      const resolvedEndFramePath =
        s.endFramePath &&
        fs.existsSync(s.endFramePath) &&
        toArtifactUrlIfWithin(artifactsDir, s.endFramePath)
          ? s.endFramePath
          : null;

      const narrationVi = (s.vietnameseNarration ?? '').trim();
      const subtitleText = (s.subtitleText ?? narrationVi).trim();
      const transitionType = s.transitionType ?? 'cut';
      const branchRole =
        s.branchRole ??
        (req.caseId === 'C3' ? (productPlateLocked ? 'ugc_locked_body' : 'ugc_hooks') : 'main');

      insertShot.run(
        shotId,
        sceneId,
        episodeId,
        s.shotCode.trim() || `E${String(episodeNumber).padStart(2, '0')}-SH${String(idx + 1).padStart(2, '0')}`,
        idx,
        safeOpMode,
        req.aspectRatio,
        s.durationSec,
        s.audioMode,
        safeCamera,
        JSON.stringify(mappedRefIds),
        resolvedStartFramePath,
        resolvedEndFramePath,
        narrationVi,
        subtitleText,
        transitionType,
        branchRole,
        productPlateLocked ? 1 : 0,
        JSON.stringify(promptDna),
        now,
      );
    });

    // 7. Create linked Case Workflow (with `preserveExistingShots: true` & `regenerateShots: false`)
    const bp = CASE_BLUEPRINTS[req.caseId];
    workflowId = `wf_${req.caseId.toLowerCase()}_${crypto.randomUUID().slice(0, 8)}`;
    const launchParams: Record<string, unknown> = {
      topic: req.episodeTitle.trim(),
      episodeTitle: req.episodeTitle.trim(),
      productName: req.seriesTitle.trim(),
      durationSec: req.durationSec,
      shotCount: req.shots.length,
      aspectRatio: req.aspectRatio,
      audioMode: req.audioMode,
      preserveExistingShots: true,
      regenerateShots: false,
      createdByAutopilot: true,
    };

    db.prepare(
      `INSERT INTO workflows (
        id, name, description, case_id, channel_id, series_id, episode_id,
        upstream_ref_attached, launch_params_json, graph_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    ).run(
      workflowId,
      `${req.seriesTitle.trim()} — Tập ${episodeNumber} (${req.caseId})`,
      `AI Autopilot · ${bp.vietnameseTitle}`,
      req.caseId,
      channelId,
      seriesId,
      episodeId,
      JSON.stringify(launchParams),
      JSON.stringify(bp.defaultGraph),
      now,
      now,
    );
  });

  // 8. Optionally launch DAG paused at `flow_bridge_handoff` + emit live SSE to Extension Side-Panel
  let runId: string | null = null;
  let pausedForFlow = false;

  if (req.launchToFlow !== false && opts.runner) {
    const run = await opts.runner.startAndExecuteRun({
      workflowId,
      episodeId,
      executionMode: req.executionMode ?? 'hybrid_flow_bridge',
    });
    runId = run.id;

    const pausedNodes = db
      .prepare(
        "SELECT node_id, node_type FROM node_executions WHERE run_id = ? AND status = 'paused_human'",
      )
      .all(run.id) as Array<{ node_id: string; node_type: string }>;
    pausedForFlow =
      pausedNodes.some((n) => n.node_type === 'flow_bridge_handoff') ||
      run.status === 'paused_human';

    sseHub.publishBridge({
      type: 'queue_updated',
      runId,
      payload: {
        source: 'autopilot_commit',
        channelId,
        seriesId,
        episodeId,
        bibleId,
      },
      timestamp: new Date().toISOString(),
    });
  }

  const shotRows = db
    .prepare('SELECT * FROM shots WHERE episode_id = ? ORDER BY shot_index ASC')
    .all(episodeId) as Array<Record<string, unknown>>;
  const committedShots = shotRows.map((row) => mapShotRowToDomain(row, artifactsDir));

  recordAiAssistLog(db, {
    feature: 'autopilot_commit',
    mode: 'dry_run',
    entityType: 'episode',
    entityId: episodeId,
    inputSummary: `series="${req.seriesTitle}", case=${req.caseId}, shots=${req.shots.length}, chars=${req.characters.length}`,
    outputSummary: `runId=${runId ?? 'none'}, pausedForFlow=${pausedForFlow}, committedShots=${committedShots.length}`,
    latencyMs: Date.now() - t0,
  });

  return {
    runId,
    workflowId,
    channelId,
    seriesId,
    episodeId,
    bibleId,
    assetIdByTempKey,
    shots: committedShots,
    pausedForFlow,
  };
}
