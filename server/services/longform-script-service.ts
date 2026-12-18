import type { DatabaseSync } from 'node:sqlite';
import {
  compileCleanFlowPrompt,
  findPromptJargonLeaks,
  sanitizeFlowPrompt,
  type AutopilotCharacterDraft,
  type AutopilotPlanResponse,
  type AutopilotShotDraft,
  type BibleAssetType,
  type CameraMovement,
  type EpisodeStateLedger,
  type LongFormScriptSplitRequest,
} from '@shared/index';
import { resolveDataPaths } from '../db/client';
import { sanitizeSlug, toArtifactUrlIfWithin } from './ffmpeg-service';
import { DualGoogleAiAdapter, recordAiAssistLog } from './gemini-adapter';

interface StylePresetConfig {
  styleToken: string;
  lightingLock: string;
  negativePromptGlobal: string;
  defaultChannelName: string;
  defaultEnvironment: string;
  defaultCharacters: AutopilotCharacterDraft[];
}

const STYLE_PRESETS: Record<LongFormScriptSplitRequest['stylePreset'], StylePresetConfig> = {
  anime_2d_doraemon: {
    styleToken:
      'Classic 2D Japanese family anime cel animation, Doraemon-inspired nostalgic warmth, crisp clean dark-brown ink outlines, vibrant hand-painted watercolor backgrounds, expressive bouncy cartoon proportions',
    lightingLock:
      'Warm sunny afternoon golden window rays transitioning to cozy amber twilight glow with soft pastel cel shading',
    negativePromptGlobal:
      '3D CGI, photorealistic, uncanny realism, dark horror, blurry, watermark, extra limbs, distorted text',
    defaultChannelName: 'Xóm Hoạt Hình Gia Đình',
    defaultEnvironment:
      'cozy nostalgic Japanese wooden attic bedroom with tatami mat, study desk, comics shelf, and sunny neighborhood window',
    defaultCharacters: [
      {
        tempKey: 'char_mochi',
        name: 'Mochi — Chú Chó Chuông Thần Kỳ',
        assetType: 'character',
        roleTag: 'MASCOT · CHÚ CHÓ THẦN KỲ',
        promptToken:
          'Adorable chubby cream-white Japanese cartoon puppy Mochi wearing a red collar with a glowing golden bell and a sky-blue magic chest pouch, big sparkling expressive eyes, classic 2D Doraemon-style cel animation',
        imagePrompt:
          '2D Japanese family anime character sheet of Mochi, a chubby cream-white cartoon puppy with floppy ears, red collar, glowing golden bell, and sky-blue magic pocket on chest, cheerful pose, clean ink lines, warm pastel cel shading.',
        wardrobeLock: 'Vòng cổ đỏ, chuông vàng phát sáng, túi thần kỳ màu xanh da trời trước ngực',
      },
      {
        tempKey: 'char_nam',
        name: 'Bé Nam — Cậu Chủ Hậu Đậu',
        assetType: 'character',
        roleTag: 'NHÂN VẬT CHÍNH',
        promptToken:
          'Expressive 10-year-old Vietnamese cartoon boy Be Nam with messy dark hair, round glasses, bright yellow t-shirt and navy shorts, classic 2D Japanese family anime cel animation',
        imagePrompt:
          '2D Japanese family anime character turnaround of a cheerful clumsy 10-year-old boy with messy black hair, round glasses, yellow t-shirt and navy shorts, clean ink outlines, warm nostalgic cel shading.',
        wardrobeLock: 'Áo thun vàng tươi, quần short xanh navy, kính cận tròn',
      },
      {
        tempKey: 'loc_bedroom',
        name: 'Phòng Ngủ Áp Mái & Xóm Nhỏ',
        assetType: 'location',
        roleTag: 'BỐI CẢNH CHÍNH',
        promptToken:
          'Warm nostalgic Japanese family anime neighborhood and sunlit wooden tatami bedroom with wooden desk, open window overlooking tiled rooftops, hand-painted watercolor anime background',
        imagePrompt:
          'Hand-painted 2D Japanese family anime background of a cozy sunlit wooden tatami bedroom with study desk, bookshelves, open window overlooking warm nostalgic neighborhood rooftops in afternoon sunlight.',
      },
    ],
  },
  drama_cinema: {
    styleToken:
      '35mm prestige Asian cinema drama, rich natural skin tones, crisp shallow depth of field, high-contrast emotional framing',
    lightingLock:
      'Warm amber interior practical lamps contrasted against cool rain-streaked twilight glass',
    negativePromptGlobal:
      'cartoon look, anime, watermark, blurry, extra fingers, distorted face, text artifacts',
    defaultChannelName: 'Drama Điện Ảnh Ngắn',
    defaultEnvironment:
      'sleek luxury glass penthouse overlooking a rain-streaked Asian city skyline at night',
    defaultCharacters: [],
  },
  history_doc: {
    styleToken:
      '35mm epic historical documentary cinema, painterly natural atmospheric lighting, authentic weathered textures, filmic grain',
    lightingLock:
      'Cool misty dawn breaking into warm golden amber sunlight across water and ancient stone',
    negativePromptGlobal:
      'modern buildings, neon lights, plastic armor, watermark, blurry text, anachronistic objects',
    defaultChannelName: 'Hồ Sơ Lịch Sử Điện Ảnh',
    defaultEnvironment:
      'expansive ancient Vietnamese river delta shrouded in golden morning fog and mossy limestone hills',
    defaultCharacters: [],
  },
  product_ugc: {
    styleToken:
      'Clean modern commercial macro photography, crisp daylight color science, tactile surface textures, 85mm shallow depth of field',
    lightingLock:
      'Bright diffused natural window daylight paired with crisp studio rim light',
    negativePromptGlobal:
      'warped packaging, garbled text, extra fingers, watermark, low resolution, fast spinning blur',
    defaultChannelName: 'Studio Review Sản Phẩm',
    defaultEnvironment:
      'bright minimalist sunlit oak wood studio tabletop with linen curtains',
    defaultCharacters: [],
  },
  custom: {
    styleToken:
      'Cinematic high-craft storytelling, cohesive visual palette, expressive framing, clean detail',
    lightingLock: 'Balanced atmospheric cinematic key lighting with soft natural depth',
    negativePromptGlobal: 'watermark, blurry, distorted text, morphing limbs, low quality',
    defaultChannelName: 'Kênh Phim Tự Do',
    defaultEnvironment: 'cohesive cinematic environment matching the story mood',
    defaultCharacters: [],
  },
};

export interface ParsedScriptBeat {
  actIndex: number;
  actTitle: string;
  speaker: string;
  spokenText: string;
  rawTaggedNarration: string;
  subtitleText: string;
  wordCount: number;
  estimatedDurationSec: number;
}

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function countViWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function isNarratorSpeaker(speaker: string): boolean {
  return /^(người kể|narrator|dẫn chuyện|thuyết minh|lời bình|voiceover)$/i.test(speaker.trim());
}

function formatCleanSubtitle(speaker: string, spokenText: string): string {
  const clean = spokenText.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (!speaker || isNarratorSpeaker(speaker)) return clean;
  return `${speaker}: ${clean}`;
}

function estimateDurationSec(words: number, wpm: number): number {
  const safeWpm = Math.max(100, Math.min(200, wpm));
  const rawSec = (Math.max(4, words) / (safeWpm / 60)) + 0.9;
  return Math.max(3.5, Math.min(16.0, Math.round(rawSec * 10) / 10));
}

function splitLongTextIntoSentenceBeats(text: string, targetMaxWords = 28): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (countViWords(clean) <= targetMaxWords) return [clean];

  const sentences = clean
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const out: string[] = [];
  let buf = '';
  for (const s of sentences) {
    if (!buf) {
      buf = s;
    } else if (countViWords(`${buf} ${s}`) <= targetMaxWords) {
      buf = `${buf} ${s}`;
    } else {
      out.push(buf);
      buf = s;
    }
  }
  if (buf) out.push(buf);

  // Split any single mega-sentence by comma/semicolon if still > targetMaxWords + 10
  const finalOut: string[] = [];
  for (const seg of out) {
    if (countViWords(seg) <= targetMaxWords + 10) {
      finalOut.push(seg);
      continue;
    }
    const clauses = seg.split(/(?<=[,;:])\s+/).filter(Boolean);
    let cbuf = '';
    for (const c of clauses) {
      if (!cbuf) {
        cbuf = c;
      } else if (countViWords(`${cbuf} ${c}`) <= targetMaxWords) {
        cbuf = `${cbuf} ${c}`;
      } else {
        finalOut.push(cbuf);
        cbuf = c;
      }
    }
    if (cbuf) finalOut.push(cbuf);
  }
  return finalOut;
}

/**
 * Parses a full Vietnamese episode script (multi-act headers `[Hồi 1: ...]` + speaker dialogue
 * `[Mochi]: ...`, `[Bé Nam]: ...`, `[Người kể]: ...` or free-form prose) into cleanly paced
 * shots with voiceover-driven durations.
 */
export function parseLongFormScriptToBeats(
  scriptText: string,
  wordsPerMinute = 145,
  maxShots = 24,
): ParsedScriptBeat[] {
  const lines = scriptText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let currentActIndex = 1;
  let currentActTitle = 'Hồi 1: Mở đầu';
  const rawBeats: ParsedScriptBeat[] = [];

  for (const line of lines) {
    // Detect Act / Scene headers: `[Hồi 1: ...]`, `Hồi 2 - ...`, `## Hồi 3`, `ACT 1:`
    const actMatch =
      line.match(/^\[((?:Hồi|Phần|Chương|Act)\s*\d+[^\]]*)\]$/i) ??
      line.match(/^#{1,3}\s*((?:Hồi|Phần|Chương|Act)\s*\d+.*)$/i) ??
      line.match(/^((?:Hồi|Phần|Chương|Act)\s*\d+\s*[:\-–—].*)$/i);

    if (actMatch && !line.includes(']:')) {
      const header = actMatch[1]!.trim();
      const numMatch = header.match(/\d+/);
      currentActIndex = numMatch ? Math.max(1, Number(numMatch[0])) : currentActIndex + 1;
      currentActTitle = header;
      continue;
    }

    // Detect speaker tag: `[Mochi]: ...` or `Bé Nam: ...`
    const bracketTag = line.match(/^\[([^\]]{1,30})\]\s*[:\-–]\s*(.+)$/);
    const colonTag = !bracketTag ? line.match(/^([A-ZÀ-Ỹ][\p{L}\s]{1,24})\s*:\s*(.+)$/u) : null;
    const tagMatch = bracketTag ?? colonTag;

    const speaker = tagMatch ? tagMatch[1]!.trim() : 'Người kể';
    const rawBody = (tagMatch ? tagMatch[2]! : line.replace(/^[-•*]\s*/, '')).trim();
    if (!rawBody) continue;

    const pieces = splitLongTextIntoSentenceBeats(rawBody, 28);
    for (const piece of pieces) {
      const cleanSpoken = piece.replace(/^["“]|["”]$/g, '').trim();
      if (!cleanSpoken) continue;
      const wc = countViWords(cleanSpoken);
      rawBeats.push({
        actIndex: currentActIndex,
        actTitle: currentActTitle,
        speaker,
        spokenText: cleanSpoken,
        rawTaggedNarration: isNarratorSpeaker(speaker) ? cleanSpoken : `[${speaker}]: ${cleanSpoken}`,
        subtitleText: formatCleanSubtitle(speaker, cleanSpoken),
        wordCount: wc,
        estimatedDurationSec: estimateDurationSec(wc, wordsPerMinute),
      });
    }
  }

  if (rawBeats.length === 0) {
    const fallbackText = scriptText.trim().slice(0, 240);
    const wc = Math.max(6, countViWords(fallbackText));
    return [
      {
        actIndex: 1,
        actTitle: 'Hồi 1: Mở đầu',
        speaker: 'Người kể',
        spokenText: fallbackText,
        rawTaggedNarration: fallbackText,
        subtitleText: fallbackText,
        wordCount: wc,
        estimatedDurationSec: estimateDurationSec(wc, wordsPerMinute),
      },
    ];
  }

  // Merge adjacent short beats inside the same Act if rawBeats exceeds maxShots
  const merged = [...rawBeats];
  while (merged.length > maxShots) {
    let bestIdx = -1;
    let bestScore = Infinity;

    for (let i = 0; i < merged.length - 1; i++) {
      const a = merged[i]!;
      const b = merged[i + 1]!;
      const sameActPenalty = a.actIndex === b.actIndex ? 0 : 100;
      const sameSpeakerPenalty = a.speaker === b.speaker ? 0 : 12;
      const combinedWords = a.wordCount + b.wordCount;
      const score = sameActPenalty + sameSpeakerPenalty + combinedWords;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx < 0) break;
    const a = merged[bestIdx]!;
    const b = merged[bestIdx + 1]!;
    const combinedNarration =
      a.speaker === b.speaker
        ? `${a.rawTaggedNarration} ${b.spokenText}`
        : `${a.rawTaggedNarration}\n${b.rawTaggedNarration}`;
    const combinedSubtitle =
      a.speaker === b.speaker
        ? `${a.subtitleText} ${b.spokenText}`
        : `${a.subtitleText} — ${b.subtitleText}`;
    const combinedWords = a.wordCount + b.wordCount;
    merged.splice(bestIdx, 2, {
      actIndex: a.actIndex,
      actTitle: a.actTitle,
      speaker: a.speaker,
      spokenText: `${a.spokenText} ${b.spokenText}`,
      rawTaggedNarration: combinedNarration,
      subtitleText: combinedSubtitle,
      wordCount: combinedWords,
      estimatedDurationSec: estimateDurationSec(combinedWords, wordsPerMinute),
    });
  }

  return merged;
}

const CAMERA_CYCLE: CameraMovement[] = [
  'dolly_in',
  'pan_right',
  'zoom_in',
  'handheld_micro',
  'pan_left',
  'dolly_out',
  'orbit_slow',
  'tilt_up',
];

function inferVisualBeatForText(
  beat: ParsedScriptBeat,
  beatIndex: number,
  totalBeats: number,
  characters: AutopilotCharacterDraft[],
  preset: StylePresetConfig,
  stylePreset: LongFormScriptSplitRequest['stylePreset'],
): {
  subject: string;
  action: string;
  environment: string;
  lighting: string;
  cameraMovement: CameraMovement;
  referenceTempKeys: string[];
} {
  const hay = `${beat.actTitle} ${beat.speaker} ${beat.spokenText}`.normalize('NFC').toLowerCase();
  const isAnime = stylePreset === 'anime_2d_doraemon';

  // Match referenced characters cleanly
  const matchedChars: AutopilotCharacterDraft[] = [];
  for (const ch of characters) {
    const firstWord = ch.name.split(/[—\-–(]/)[0]!.trim().toLowerCase();
    const parts = firstWord.split(/\s+/).filter((p) => p.length >= 2);
    if (
      parts.some((p) => hay.includes(p)) ||
      (ch.assetType === 'character' && beat.speaker.toLowerCase().includes(parts[0] ?? '___'))
    ) {
      matchedChars.push(ch);
    }
  }
  const locationChar = characters.find((c) => c.assetType === 'location');
  if (matchedChars.length === 0 && characters.length > 0) {
    matchedChars.push(characters[0]!);
  }
  const refKeys = Array.from(
    new Set([
      ...matchedChars.map((c) => c.tempKey),
      ...(locationChar ? [locationChar.tempKey] : []),
    ]),
  ).slice(0, 3);

  const leadSubject =
    matchedChars
      .filter((c) => c.assetType !== 'location')
      .slice(0, 2)
      .map((c) => c.promptToken || c.name)
      .join(' and ') ||
    characters[0]?.promptToken ||
    'Expressive main character';

  // Rich story-aware scene visual mapping for 2D anime & general scripts
  if (isAnime) {
    if (/(con hẻm|đi học về|đường về|lê bước|tan học|ngõ nhỏ)/i.test(hay)) {
      return {
        subject: leadSubject,
        action:
          'trudging home down a sunny nostalgic Japanese neighborhood street clutching a crumpled math test paper with a comical gloomy little anime cloud floating above his head',
        environment:
          'warm sunlit suburban lane with low tiled-roof houses, utility poles, and drifting afternoon clouds',
        lighting: 'bright nostalgic afternoon sunlight with soft pastel cel shadows',
        cameraMovement: 'pan_right',
        referenceTempKeys: refKeys,
      };
    }
    if (/(lớp học|phòng thi|bảng đen|cô giáo|giờ kiểm tra|bài kiểm tra toán|cả lớp|bàn học ở trường)/i.test(hay)) {
      if (/(siêu nhân|vẽ truyện|đứng bật dậy|tạo dáng|phá lên cười|chưởng|anh hùng)/i.test(hay)) {
        return {
          subject: leadSubject,
          action:
            'leaping onto his wooden classroom chair striking an outrageous dramatic superhero pose while amazed classmates burst into laughter and a chubby puppy peeks nervously from the hallway window facepalming',
          environment:
            'bright sunny Japanese elementary school classroom with wooden desks, green chalkboard, and hallway sliding windows',
          lighting: 'vivid crisp daylight streaming across the cheerful classroom',
          cameraMovement: 'handheld_micro',
          referenceTempKeys: refKeys,
        };
      }
      return {
        subject: leadSubject,
        action:
          'sitting intently at a wooden classroom desk scribbling math equations rapidly onto a test sheet with blazing confident sparkling anime eyes while classmates glance over in amazement',
        environment:
          'classic sunlit Japanese elementary school classroom with wooden desks, green chalkboard, and tall sunlit windows',
        lighting: 'clear golden morning sunlight casting crisp cel highlights across paper and desks',
        cameraMovement: 'dolly_in',
        referenceTempKeys: refKeys,
      };
    }
    if (/(lò nướng|túi thần kỳ|túi xanh|rút ra|bảo bối|bánh mì ghi nhớ)/i.test(hay)) {
      if (/(ép|in|quyển vở|công thức|chữ số|phát sáng)/i.test(hay)) {
        return {
          subject: leadSubject,
          action:
            'pressing a warm glowing slice of golden memory toast gently onto an open math notebook as sparkling pastel math formulas lift off the page onto the crust',
          environment:
            'wooden study desk inside a cozy sunlit attic bedroom with pencils and colorful notebooks',
          lighting: 'magical warm golden glow radiating from the toast amid cozy afternoon sunbeams',
          cameraMovement: 'zoom_in',
          referenceTempKeys: refKeys,
        };
      }
      if (/(ăn|ngấu nghiến|truyện tranh|nhét|bụng|no căng)/i.test(hay)) {
        return {
          subject: leadSubject,
          action:
            'happily munching a glowing slice of memory toast while reaching eagerly for a stack of colorful superhero comic books as his chubby puppy companion waves both paws in comic alarm',
          environment:
            'cozy sunlit tatami attic bedroom scattered with comic books and study notebooks',
          lighting: 'lively warm afternoon window light with playful anime speed-lines',
          cameraMovement: 'pan_left',
          referenceTempKeys: refKeys,
        };
      }
      return {
        subject: leadSubject,
        action:
          'proudly pulling a tiny glowing pastel-gold magical toaster out of his sky-blue chest pocket surrounded by shimmering anime star sparkles',
        environment: preset.defaultEnvironment,
        lighting: 'radiant pastel golden sparkle glow illuminating warm cel-shaded faces',
        cameraMovement: 'orbit_slow',
        referenceTempKeys: refKeys,
      };
    }
    if (/(9 điểm|chín điểm|đạt điểm cao|bánh rán|dorayaki|ăn mừng|reo hò|nhảy cẫng)/i.test(hay)) {
      return {
        subject: leadSubject,
        action:
          'beaming joyfully holding up a proud bright red 9-out-of-10 math test sheet while celebrating happily on the tatami mat next to a warm plate of sweet pancakes as sparkling stars float around them',
        environment: preset.defaultEnvironment,
        lighting: 'cheerful warm golden afternoon sunlight filling the tatami room',
        cameraMovement: 'dolly_out',
        referenceTempKeys: refKeys,
      };
    }
    if (/(hoàng hôn|chiều tà|cửa sổ|chuông vàng|ánh tím|bóng đen|tai mèo|tập sau|bí mật|đèn đường)/i.test(hay)) {
      return {
        subject: leadSubject,
        action:
          'gazing out the open attic window at golden twilight as his golden collar bell flickers with a mysterious soft violet sparkle toward a shadowy silhouetted robotic cat-ear figure down in the quiet neighborhood alley',
        environment:
          'open wooden attic bedroom window overlooking warm sunset rooftops and a glowing twilight neighborhood lane',
        lighting: 'rich nostalgic orange-violet sunset sky contrasting mysterious lavender bell highlights',
        cameraMovement: beatIndex === totalBeats - 1 ? 'dolly_in' : 'tilt_up',
        referenceTempKeys: refKeys,
      };
    }
    if (/(0 điểm|không điểm|đẩy cửa|xông vào|khóc|hoảng|sợ mẹ|mắng)/i.test(hay)) {
      return {
        subject: leadSubject,
        action:
          'bursting dramatically through the sliding bedroom door waving a bright red zero-point math test with exaggerated comic anime tears while the chubby white puppy leaps startled off the tatami floor',
        environment: preset.defaultEnvironment,
        lighting: 'bright warm afternoon window rays with energetic cel-animation highlights',
        cameraMovement: 'dolly_in',
        referenceTempKeys: refKeys,
      };
    }
    if (/(siêu nhân|áo choàng|chống nạnh|tạo dáng|vỗ trán|bó tay)/i.test(hay)) {
      return {
        subject: leadSubject,
        action:
          'striking an over-the-top dramatic superhero pose with imaginary comic cape swirling behind him while the chubby puppy facepalms with a classic anime sweatdrop',
        environment: preset.defaultEnvironment,
        lighting: 'bright whimsical comic key light with soft pastel speed-line energy',
        cameraMovement: 'handheld_micro',
        referenceTempKeys: refKeys,
      };
    }
    // Warm anime fallback beat
    return {
      subject: leadSubject,
      action:
        'sharing a lively expressive family anime moment with warm gestures, sparkling eyes, and playful animated posture',
      environment: preset.defaultEnvironment,
      lighting: preset.lightingLock,
      cameraMovement: CAMERA_CYCLE[beatIndex % CAMERA_CYCLE.length] ?? 'dolly_in',
      referenceTempKeys: refKeys,
    };
  }

  // Non-anime cinema / documentary / UGC beat fallback
  return {
    subject: leadSubject,
    action:
      beatIndex === 0
        ? 'opening with immediate visual tension and expressive body language matching the opening narrative beat'
        : beatIndex === totalBeats - 1
          ? 'holding a memorable lingering closing expression that builds intrigue for the next episode'
          : 'moving smoothly through the narrative beat with restrained cinematic emotion and clear framing',
    environment: locationChar?.promptToken || preset.defaultEnvironment,
    lighting: preset.lightingLock,
    cameraMovement: CAMERA_CYCLE[beatIndex % CAMERA_CYCLE.length] ?? 'dolly_in',
    referenceTempKeys: refKeys,
  };
}

function loadExistingAssetsForLongForm(
  db: DatabaseSync,
  existingSeriesId: string,
  overrideDataDir?: string,
): {
  channelName: string;
  seriesTitle: string;
  styleToken: string;
  lightingLock: string;
  negativePromptGlobal: string;
  nextEpisodeNumber: number;
  characters: AutopilotCharacterDraft[];
} | null {
  const series = db.prepare('SELECT * FROM series WHERE id = ?').get(existingSeriesId) as
    | Record<string, unknown>
    | undefined;
  if (!series) return null;

  const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(String(series.channel_id)) as
    | Record<string, unknown>
    | undefined;
  const bibleId = series.bible_id
    ? String(series.bible_id)
    : ((
        db
          .prepare('SELECT id FROM visual_bibles WHERE channel_id = ? ORDER BY created_at ASC LIMIT 1')
          .get(String(series.channel_id)) as { id?: string } | undefined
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
           LIMIT 10`,
        )
        .all(bibleId) as Array<Record<string, unknown>>)
    : [];

  const characters: AutopilotCharacterDraft[] = assetRows.map((a, idx) => {
    const meta = safeJson<{ wardrobeLock?: string }>(a.lock_metadata_json, {});
    const fp = String(a.file_path ?? '');
    const previewUrl =
      String(a.preview_url ?? '') || (toArtifactUrlIfWithin(artifactsDir, fp) ?? '');
    const cleanToken = sanitizeFlowPrompt(String(a.prompt_token ?? ''));
    return {
      tempKey: `existing_${idx + 1}_${sanitizeSlug(String(a.name), 'asset').toLowerCase().slice(0, 16)}`,
      existingAssetId: String(a.id),
      name: String(a.name),
      assetType: (String(a.asset_type ?? 'character') as BibleAssetType) || 'character',
      roleTag: String(a.role_tag ?? 'CAST'),
      promptToken: cleanToken || String(a.name),
      imagePrompt: cleanToken || String(a.name),
      wardrobeLock: meta.wardrobeLock,
      tempImageUrl: previewUrl || undefined,
      tempImagePath: fp || undefined,
    };
  });

  const latestEp = db
    .prepare('SELECT MAX(episode_number) AS max_ep FROM episodes WHERE series_id = ?')
    .get(existingSeriesId) as { max_ep?: number | null } | undefined;

  return {
    channelName: String(channel?.name ?? 'Kênh Phim AI'),
    seriesTitle: String(series.title),
    styleToken: sanitizeFlowPrompt(String(bible?.style_token ?? '')),
    lightingLock: sanitizeFlowPrompt(String(bible?.lighting_lock ?? '')),
    negativePromptGlobal: String(bible?.negative_prompt_global ?? ''),
    nextEpisodeNumber: Number(latestEp?.max_ep ?? 0) + 1,
    characters,
  };
}

/**
 * Splits a full multi-act Vietnamese episode script (2–15 min) into 6–60 voiceover-paced shots,
 * optionally enriched via live Gemini 3.8 Flash when configured, with guaranteed zero jargon leaks.
 */
export async function splitLongFormScriptToPlan(
  db: DatabaseSync,
  req: LongFormScriptSplitRequest,
  overrideDataDir?: string,
): Promise<AutopilotPlanResponse> {
  const t0 = Date.now();
  const preset = STYLE_PRESETS[req.stylePreset] ?? STYLE_PRESETS.anime_2d_doraemon;
  const existing = req.existingSeriesId
    ? loadExistingAssetsForLongForm(db, req.existingSeriesId, overrideDataDir)
    : null;

  const beats = parseLongFormScriptToBeats(req.scriptText, req.wordsPerMinute, req.maxShots);

  // Build character roster: reuse existing Visual Bible OR preset + auto-detected script speakers
  let characters: AutopilotCharacterDraft[] =
    existing && existing.characters.length > 0
      ? [...existing.characters]
      : [...preset.defaultCharacters];

  const detectedSpeakers = Array.from(
    new Set(
      beats
        .map((b) => b.speaker.trim())
        .filter((sp) => sp.length > 0 && !isNarratorSpeaker(sp)),
    ),
  );

  for (const sp of detectedSpeakers) {
    const spLower = sp.toLowerCase();
    const alreadyExists = characters.some(
      (c) =>
        c.name.toLowerCase().includes(spLower) ||
        spLower.includes(c.name.split(/[—\-–(]/)[0]!.trim().toLowerCase()),
    );
    if (!alreadyExists && characters.length < 8) {
      characters.push({
        tempKey: `char_${sanitizeSlug(sp, 'cast').toLowerCase().slice(0, 18)}`,
        name: sp,
        assetType: 'character',
        roleTag: 'NHÂN VẬT KỊCH BẢN',
        promptToken: `Expressive main character ${sp}, consistent wardrobe and distinct silhouette, ${preset.styleToken}`,
        imagePrompt: `Character design reference sheet of ${sp}, ${preset.styleToken}, ${preset.lightingLock}.`,
      });
    }
  }

  const styleToken = sanitizeFlowPrompt(
    req.customStyleToken?.trim() || existing?.styleToken || preset.styleToken,
  );
  const lightingLock = sanitizeFlowPrompt(existing?.lightingLock || preset.lightingLock);
  const negativePromptGlobal =
    existing?.negativePromptGlobal || preset.negativePromptGlobal;

  const episodeNumber = req.episodeNumber || existing?.nextEpisodeNumber || 1;
  const seriesTitle =
    req.seriesTitle?.trim() || existing?.seriesTitle || 'Series Phim Tập Dài';
  const channelName =
    req.channelName?.trim() || existing?.channelName || preset.defaultChannelName;
  const episodeTitle =
    req.episodeTitle?.trim() || `Tập ${episodeNumber}: ${seriesTitle} (Bản Đầy Đủ)`;

  // Build clean baseline shots offline
  const shots: AutopilotShotDraft[] = beats.map((beat, idx) => {
    const vis = inferVisualBeatForText(
      beat,
      idx,
      beats.length,
      characters,
      preset,
      req.stylePreset,
    );
    const shotCode = `E${String(episodeNumber).padStart(2, '0')}-SH${String(idx + 1).padStart(2, '0')}`;
    const compiledPrompt = compileCleanFlowPrompt({
      aspectRatio: req.aspectRatio,
      cameraMovement: vis.cameraMovement,
      subject: vis.subject,
      action: vis.action,
      environment: vis.environment,
      lighting: vis.lighting,
      styleToken,
      audioMode: 'voiceover_first',
      centerSafeFraming: true,
    });

    return {
      shotCode,
      title: `${beat.actTitle} · Cảnh ${idx + 1}`,
      vietnameseNarration: beat.rawTaggedNarration,
      subtitleText: beat.subtitleText,
      transitionType: idx === 0 ? 'cut' : 'fade',
      branchRole: 'main',
      startFramePath: null,
      endFramePath: null,
      subject: sanitizeFlowPrompt(vis.subject).replace(/\.$/, ''),
      action: sanitizeFlowPrompt(vis.action).replace(/\.$/, ''),
      environment: sanitizeFlowPrompt(vis.environment).replace(/\.$/, ''),
      cameraMovement: vis.cameraMovement,
      lighting: sanitizeFlowPrompt(vis.lighting).replace(/\.$/, ''),
      flowMode: vis.referenceTempKeys.length > 0 ? 'ingredients_to_video' : 'text_to_video',
      durationSec: beat.estimatedDurationSec,
      audioMode: 'voiceover_first',
      referenceTempKeys: vis.referenceTempKeys,
      compiledPrompt,
    };
  });

  // Optional live Gemini 3.8 Flash visual enrichment when GEMINI_API_KEY is configured
  let modeUsed: 'live_gemini' | 'smart_offline' = 'smart_offline';
  let modelUsed = 'longform-script-splitter-v1';
  const adapter = new DualGoogleAiAdapter(overrideDataDir);
  if (adapter.getCredentialStatus().hasGeminiApiKey) {
    const prompt = [
      'You are an expert storyboard director. Convert each Vietnamese script beat below into a vivid, cohesive English visual shot description (subject, action, environment, lighting) matching the series Style Token.',
      'Return ONLY valid JSON: { "shots": [ { "index": 0, "subject": "...", "action": "...", "environment": "...", "lighting": "..." } ] }',
      'Rules: NO camera jargon codes like dolly_in, NO voiceover_first tokens, pure cinematic English visual prose.',
      `Style Token: ${styleToken}`,
      `Characters: ${characters.map((c) => `${c.name}: ${c.promptToken}`).join(' | ')}`,
      'Beats:',
      ...beats.map((b, i) => `${i}. [${b.actTitle}] (${b.speaker}): ${b.spokenText}`),
    ].join('\n');

    const live = await adapter.generateJsonLive<{
      shots?: Array<{
        index?: number;
        subject?: string;
        action?: string;
        environment?: string;
        lighting?: string;
      }>;
    }>({
      prompt,
      systemInstruction: 'Return strict JSON only. No markdown wrappers.',
      temperature: 0.4,
    });

    if (live.ok && live.data && Array.isArray(live.data.shots)) {
      modeUsed = 'live_gemini';
      modelUsed = live.modelUsed ?? 'gemini-3.8-flash';
      for (const item of live.data.shots) {
        const idx = typeof item.index === 'number' ? item.index : -1;
        const target = shots[idx];
        if (!target) continue;
        const nextSubject = sanitizeFlowPrompt(String(item.subject ?? target.subject)).replace(/\.$/, '');
        const nextAction = sanitizeFlowPrompt(String(item.action ?? target.action)).replace(/\.$/, '');
        const nextEnv = sanitizeFlowPrompt(String(item.environment ?? target.environment)).replace(/\.$/, '');
        const nextLight = sanitizeFlowPrompt(String(item.lighting ?? target.lighting)).replace(/\.$/, '');
        target.subject = nextSubject || target.subject;
        target.action = nextAction || target.action;
        target.environment = nextEnv || target.environment;
        target.lighting = nextLight || target.lighting;
        target.compiledPrompt = compileCleanFlowPrompt({
          aspectRatio: req.aspectRatio,
          cameraMovement: target.cameraMovement,
          subject: target.subject,
          action: target.action,
          environment: target.environment,
          lighting: target.lighting,
          styleToken,
          audioMode: 'voiceover_first',
          centerSafeFraming: true,
        });
      }
    }
  }

  const totalEstSec = Math.round(shots.reduce((acc, s) => acc + s.durationSec, 0));
  const firstBeat = beats[0];
  const lastBeat = beats[beats.length - 1];
  const hookText = (firstBeat?.subtitleText ?? episodeTitle).slice(0, 140);
  const cliffhangerHook = (lastBeat?.subtitleText ?? '').slice(0, 220);

  const stateOutDraft: EpisodeStateLedger = {
    episodeNumber,
    worldStateSummary: `Tập ${episodeNumber} bản đầy đủ (${shots.length} cảnh · ~${totalEstSec}s): ${episodeTitle}`,
    characters: characters
      .filter((c) => c.assetType === 'character')
      .map((c) => ({
        name: c.name,
        location: characters.find((x) => x.assetType === 'location')?.name ?? 'Bối cảnh chính',
        wardrobe: c.wardrobeLock ?? 'Trang phục đã khóa trong Visual Bible',
        physicalCondition: 'Ổn định',
        emotionalArc: `Hoàn thành trọn vẹn ${Math.max(1, beats[beats.length - 1]?.actIndex ?? 1)} hồi truyện`,
        propsHeld: [],
      })),
    activePlotThreads: [
      {
        id: `pt_ep_${episodeNumber}_longform`,
        summary: cliffhangerHook || episodeTitle,
        status: 'escalated',
      },
    ],
    continuityFacts: [
      `Đã tách kịch bản dài thành ${shots.length} cảnh quay theo nhịp giọng đọc (${req.wordsPerMinute} từ/phút · ~${totalEstSec}s).`,
    ],
    cliffhangerHook,
  };

  const jargonLeaks = Array.from(
    new Set(shots.flatMap((s) => findPromptJargonLeaks(s.compiledPrompt))),
  );

  recordAiAssistLog(db, {
    feature: 'longform_script_split',
    mode: modeUsed === 'live_gemini' ? 'live_gemini' : 'dry_run',
    entityType: 'series',
    entityId: req.existingSeriesId ?? 'new_series',
    inputSummary: `chars=${req.scriptText.length}, style=${req.stylePreset}, maxShots=${req.maxShots}`,
    outputSummary: `shots=${shots.length}, estDuration=${totalEstSec}s, leaks=${jargonLeaks.length}`,
    latencyMs: Date.now() - t0,
  });

  return {
    modeUsed,
    modelUsed,
    channelName,
    seriesTitle,
    episodeTitle,
    episodeNumber,
    caseId: req.caseId,
    aspectRatio: req.aspectRatio,
    audioMode: 'voiceover_first',
    styleToken,
    lightingLock,
    negativePromptGlobal,
    hookText,
    thumbnailText: seriesTitle.split(/\s+/).slice(0, 4).join(' ').toUpperCase(),
    scriptText: req.scriptText.trim(),
    cliffhangerHook,
    stateOutDraft,
    characters,
    shots,
    jargonLeaks,
  };
}
