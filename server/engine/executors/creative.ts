import {
  PRICING_2026,
  type EpisodeStateLedger,
  type NextEpisodeTuning,
} from '@shared/index';
import { calculateBeatBarGrid } from '../../services/ffmpeg-service';
import type { NodeExecutionContext, NodeExecutionResult } from '../types';

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Node #1: channel_series_trigger
 */
export async function executeChannelSeriesTrigger(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const channel = ctx.workflow.channelId
    ? (ctx.db.prepare('SELECT * FROM channels WHERE id = ?').get(ctx.workflow.channelId) as
        | Record<string, unknown>
        | undefined)
    : undefined;
  const series = ctx.workflow.seriesId
    ? (ctx.db.prepare('SELECT * FROM series WHERE id = ?').get(ctx.workflow.seriesId) as
        | Record<string, unknown>
        | undefined)
    : undefined;
  const episodeId = ctx.run.episodeId ?? ctx.workflow.episodeId;
  const episode = episodeId
    ? (ctx.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as
        | Record<string, unknown>
        | undefined)
    : undefined;

  const nextEpisodeTuning = series
    ? safeJson<NextEpisodeTuning | null>(series.next_episode_tuning_json, null)
    : null;

  ctx.log(
    `Triggered Case ${ctx.caseId} (${ctx.executionMode}) for channel="${channel?.name ?? 'Default'}" episode="${episode?.title ?? 'Standalone'}".`,
  );

  return {
    status: 'completed',
    output: {
      caseId: ctx.caseId,
      channelId: channel?.id ?? null,
      channelName: channel?.name ?? 'FlowForge Channel',
      seriesId: series?.id ?? null,
      seriesTitle: series?.title ?? 'Untitled Series',
      audioMode: String(series?.audio_mode ?? 'voiceover_first'),
      aspectRatio: String(series?.aspect_ratio ?? channel?.default_aspect_ratio ?? '9:16'),
      centerSafeFraming: Boolean(series?.center_safe_framing ?? 1),
      episodeId: episode?.id ?? null,
      episodeNumber: Number(episode?.episode_number ?? 1),
      episodeTitle: String(episode?.title ?? ctx.launchParams.topic ?? ctx.launchParams.projectTitle ?? 'Tập Mới'),
      nextEpisodeTuning,
      launchParams: ctx.launchParams,
    },
  };
}

/**
 * Node #2: bible_state_loader
 */
export async function executeBibleStateLoader(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const seriesId = ctx.workflow.seriesId;
  const series = seriesId
    ? (ctx.db.prepare('SELECT * FROM series WHERE id = ?').get(seriesId) as
        | Record<string, unknown>
        | undefined)
    : undefined;

  const bibleId = series?.bible_id
    ? String(series.bible_id)
    : (
        ctx.db
          .prepare('SELECT id FROM visual_bibles WHERE channel_id = ? LIMIT 1')
          .get(ctx.workflow.channelId ?? '') as { id?: string } | undefined
      )?.id;

  const bible = bibleId
    ? (ctx.db.prepare('SELECT * FROM visual_bibles WHERE id = ?').get(bibleId) as
        | Record<string, unknown>
        | undefined)
    : undefined;

  const assets = bibleId
    ? (ctx.db
        .prepare('SELECT * FROM bible_assets WHERE bible_id = ? ORDER BY created_at ASC')
        .all(bibleId) as Array<Record<string, unknown>>)
    : [];

  const episodeId = ctx.run.episodeId ?? ctx.workflow.episodeId;
  const episode = episodeId
    ? (ctx.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as
        | Record<string, unknown>
        | undefined)
    : undefined;

  let stateIn = episode
    ? safeJson<EpisodeStateLedger | null>(episode.state_in_json, null)
    : null;

  // In multi-episode batch runs (Phase A sequential chain), inherit the previous episode's
  // freshly generated `state_out_json` directly into Episode N+1 if it is newer!
  if (episode && ctx.run.batchRunId) {
    const prevEp = ctx.db
      .prepare(
        'SELECT state_out_json FROM episodes WHERE series_id = ? AND episode_number = ? LIMIT 1',
      )
      .get(String(episode.series_id), Number(episode.episode_number) - 1) as
      | { state_out_json?: string | null }
      | undefined;
    if (prevEp?.state_out_json) {
      const prevStateOut = safeJson<EpisodeStateLedger | null>(prevEp.state_out_json, null);
      if (prevStateOut) {
        stateIn = prevStateOut;
        ctx.db
          .prepare('UPDATE episodes SET state_in_json = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(prevStateOut), new Date().toISOString(), String(episode.id));
      }
    }
  }

  const refCount = assets.length;
  ctx.log(
    `Loaded Visual Bible "${bible?.name ?? 'Default'}" (${refCount} assets; Veo ceiling=3, Omni ceiling=6) and State[N-1] (ep #${stateIn?.episodeNumber ?? 0}).`,
  );

  return {
    status: 'completed',
    output: {
      bibleId: bible?.id ?? null,
      bibleName: bible?.name ?? 'Default Visual Bible',
      styleToken: String(bible?.style_token ?? '35mm cinematic realism'),
      lightingLock: String(bible?.lighting_lock ?? 'balanced atmospheric key light'),
      negativePromptGlobal: String(bible?.negative_prompt_global ?? 'watermark, blurry, morphing hands'),
      assets: assets.map((a) => ({
        id: String(a.id),
        name: String(a.name),
        assetType: String(a.asset_type),
        roleTag: String(a.role_tag),
        promptToken: String(a.prompt_token),
        filePath: String(a.file_path ?? ''),
        lockMetadata: safeJson<Record<string, unknown>>(a.lock_metadata_json, {}),
      })),
      veoRefLimit: PRICING_2026.vertexAiGa.maxReferenceImages,
      omniRefLimit: PRICING_2026.geminiDeveloperApi.maxReferenceImages,
      stateIn,
    },
  };
}

/**
 * Node #3: story_script_agent
 * Supports: audio_first_narration, serialized_drama_delta, ugc_cartesian_splitter, cinematic_previz_script
 */
export async function executeStoryScriptAgent(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const mode = String(ctx.node.config.mode ?? 'serialized_drama_delta');
  const episodeId = ctx.run.episodeId ?? ctx.workflow.episodeId;
  const episode = episodeId
    ? (ctx.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as
        | Record<string, unknown>
        | undefined)
    : undefined;

  const triggerOut = Object.values(ctx.upstreamOutputs).find((o) => 'episodeTitle' in o) ?? {};
  const bibleOut = Object.values(ctx.upstreamOutputs).find((o) => 'stateIn' in o) ?? {};
  const tuning = triggerOut.nextEpisodeTuning as NextEpisodeTuning | null | undefined;

  const title = String(
    episode?.title ??
      ctx.launchParams.topic ??
      ctx.launchParams.projectTitle ??
      ctx.launchParams.productName ??
      'Tập Sản Xuất Mới',
  );
  const existingScript = String(episode?.script_text ?? '');
  const existingHook = String(
    episode?.hook_text ?? ctx.launchParams.episodeHook ?? `Ngay giây đầu tiên, ${title} đảo ngược mọi dự đoán.`,
  );

  // Case C3: Split into N Hooks + 1 Locked Honest Product Demo Body + M CTAs
  if (mode === 'ugc_cartesian_splitter' || ctx.caseId === 'C3') {
    const productName = String(
      ctx.launchParams.productName ?? 'Cà Phê Phin Lạnh Đắk Lắk — Bản Lon 250ml',
    );
    const hookCount = Math.max(1, Math.min(8, Number(ctx.launchParams.hookCount ?? ctx.node.config.hookCount ?? 3)));
    const ctaCount = Math.max(1, Math.min(4, Number(ctx.launchParams.ctaCount ?? ctx.node.config.ctaCount ?? 2)));

    const hookAngles = [
      `Mở nắp ${productName} trong 3 giây: lớp crema lạnh sánh ngay trên bàn làm việc.`,
      `Cận cảnh đổ ${productName} qua đá viên: không cần chờ pha phin 15 phút.`,
      `Góc cận bàn làm việc 2 giờ chiều: mở lon ${productName} giữ trọn vị rang mộc.`,
      `So sánh thời gian pha chế: 15 phút chờ nhỏ giọt hay 3 giây bật nắp ${productName}.`,
      `Ánh sáng studio cận bề mặt giọt sương lạnh phủ ngoài lon ${productName}.`,
    ];

    const hooks = Array.from({ length: hookCount }, (_, i) => ({
      id: `hook_${i + 1}`,
      index: i + 1,
      hookText: hookAngles[i % hookAngles.length]!,
      durationSec: 2,
    }));

    const ctas = Array.from({ length: ctaCount }, (_, i) => ({
      id: `cta_${i + 1}`,
      text:
        i % 2 === 0
          ? `Xem chi tiết thành phần & ưu đãi ${productName} ở giỏ hàng góc trái. #Ad`
          : `Đặt thử combo 6 lon ${productName} giao nhanh hôm nay. #Ad`,
    }));

    const lockedProductBody = {
      id: 'locked_body_1',
      testimonialStyle: 'honest_product_demo',
      narration: `Giới thiệu sản phẩm ${productName}: chiết xuất cà phê Robusta Đắk Lắk ủ lạnh, đóng lon tiện lợi, giữ nguyên hương vị rang mộc.`,
      promptDirective:
        'Exact locked product from product_plate reference image, preserve original packaging unmodified, slow dolly_in on condensation droplets, no rapid 360 spin',
      durationSec: 3,
    };

    ctx.log(
      `Split C3 UGC campaign into ${hooks.length} Hooks × 1 Locked Product Body (honest_product_demo) × ${ctas.length} CTAs = ${hooks.length * ctas.length} variants.`,
    );

    return {
      status: 'completed',
      output: {
        mode,
        productName,
        testimonialStyle: 'honest_product_demo',
        hooks,
        lockedProductBody,
        ctas,
        totalVariants: hooks.length * ctas.length,
        scriptText: `${hooks[0]?.hookText ?? ''} ${lockedProductBody.narration} ${ctas[0]?.text ?? ''}`,
      },
    };
  }

  // Standard / Serialized / Audio-First / Previz Script Generation
  const baseScript =
    existingScript.trim().length > 20
      ? existingScript
      : `${existingHook} Từng chi tiết trong ${title} mở ra manh mối mới dẫn thẳng tới cao trào cuối tập. ${
          tuning ? `[Áp dụng Post-Mortem Tuning: ${tuning.hookPacingAdjustment}]` : ''
        }`;

  const sentences = baseScript
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const beats = (sentences.length > 0 ? sentences : [baseScript]).slice(0, 4).map((text, idx) => ({
    beatIndex: idx + 1,
    shotCode: `E${String(triggerOut.episodeNumber ?? 1).padStart(2, '0')}-B${String(idx + 1).padStart(2, '0')}`,
    narration: text,
    estimatedDurationSec: Math.max(2, Math.min(6, Math.round((text.split(/\s+/).length / 2.3) * 10) / 10)),
  }));

  const prevState = bibleOut.stateIn as EpisodeStateLedger | null | undefined;
  const nextEpNumber = Number(episode?.episode_number ?? (prevState?.episodeNumber ?? 0) + 1);
  const stateOutDraft: EpisodeStateLedger = {
    episodeNumber: nextEpNumber,
    worldStateSummary: `Sau diễn biến "${title}", mạch xung đột chính tiếp tục leo thang sang tập ${nextEpNumber + 1}.`,
    characters: prevState?.characters ?? [],
    activePlotThreads: [
      ...(prevState?.activePlotThreads ?? []),
      {
        id: `pt_ep_${nextEpNumber}`,
        summary: `Diễn biến mở khóa từ tập ${nextEpNumber}: ${title}`,
        status: 'escalated',
      },
    ],
    continuityFacts: [
      ...(prevState?.continuityFacts ?? []),
      `Tập ${nextEpNumber} hoàn tất kịch bản với ${beats.length} beat chuẩn hóa.`,
    ],
    cliffhangerHook: beats[beats.length - 1]?.narration ?? existingHook,
  };

  // During Batch Phase A, persist draft state_out on Episode N and chain into Episode N+1 (draft)
  if (episodeId && ctx.run.batchRunId) {
    const nowBatch = new Date().toISOString();
    ctx.db
      .prepare('UPDATE episodes SET state_out_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(stateOutDraft), nowBatch, episodeId);
    if (episode) {
      ctx.db
        .prepare(
          "UPDATE episodes SET state_in_json = ?, updated_at = ? WHERE series_id = ? AND episode_number = ? AND status = 'draft'",
        )
        .run(
          JSON.stringify(stateOutDraft),
          nowBatch,
          String(episode.series_id),
          Number(episode.episode_number) + 1,
        );
    }
  }

  ctx.log(
    `Compiled ${beats.length} narrative beats (${mode}) for "${title}"${tuning ? ' with Post-Mortem tuning applied' : ''}.`,
  );

  return {
    status: 'completed',
    output: {
      mode,
      episodeId,
      title,
      hookText: existingHook,
      scriptText: baseScript,
      beats,
      stateOutDraft,
      tuningApplied: Boolean(tuning),
    },
  };
}

/**
 * Node #6: audio_tts_bgm_engine
 * Runs BEFORE Shot Director in C1 (Audio-First) and C6 (Music BPM-First).
 */
export async function executeAudioTtsBgmEngine(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const mode = String(ctx.node.config.mode ?? 'voiceover_first');
  const scriptOut = Object.values(ctx.upstreamOutputs).find((o) => Array.isArray(o.beats)) ?? {};
  const beats = (scriptOut.beats as Array<{ beatIndex: number; narration: string; estimatedDurationSec: number }>) ?? [
    { beatIndex: 1, narration: 'Mở đầu nhịp nhạc điện ảnh.', estimatedDurationSec: 3 },
    { beatIndex: 2, narration: 'Cao trào chuyển cảnh theo phách.', estimatedDurationSec: 3 },
  ];

  if (mode === 'lyria_bpm_grid' || ctx.caseId === 'C6') {
    const bpm = Number(ctx.launchParams.bpm ?? ctx.node.config.bpm ?? 124);
    const beatsPerBar = Number(ctx.launchParams.beatsPerBar ?? ctx.node.config.beatsPerBar ?? 4);
    const durationSec = Math.max(8, Number(ctx.launchParams.durationSec ?? 16));
    const grid = calculateBeatBarGrid({ bpm, beatsPerBar, durationSec });

    ctx.log(
      `Generated Lyria 3.5 beat-bar grid (${grid.bpm} BPM, ${grid.beatsPerBar} beats/bar, ${grid.secondsPerBar}s/bar, ${grid.bars.length} bars, clean of Content ID).`,
    );

    return {
      status: 'completed',
      estimatedCostUsd: PRICING_2026.geminiDeveloperApi.lyria35PerTrackUsd,
      output: {
        mode: 'lyria_bpm_grid',
        bgmModel: 'lyria-3.5',
        contentIdClean: true,
        forbidBackgroundMusicInVideo: true,
        beatGrid: grid,
      },
    };
  }

  // voiceover_first (C1 default — locks Vietnamese 6-tone timing BEFORE video gen!)
  let cursor = 0;
  const timedBeats = beats.map((b) => {
    const startSec = Math.round(cursor * 100) / 100;
    const dur = Math.max(2, b.estimatedDurationSec || 2.5);
    cursor += dur;
    return {
      ...b,
      startSec,
      endSec: Math.round(cursor * 100) / 100,
      durationSec: dur,
    };
  });

  const ttsCost = (cursor / 60) * PRICING_2026.geminiDeveloperApi.gemini38TtsPerMinuteUsd;
  const bgmCost = PRICING_2026.geminiDeveloperApi.lyria35PerTrackUsd;

  ctx.log(
    `Locked voiceover_first audio timeline (${timedBeats.length} beats, ${cursor.toFixed(1)}s total) with Gemini 3.8 TTS + Lyria 3.5 ($${(ttsCost + bgmCost).toFixed(3)}).`,
  );

  return {
    status: 'completed',
    estimatedCostUsd: Math.round((ttsCost + bgmCost) * 1000) / 1000,
    output: {
      mode: 'voiceover_first',
      ttsModel: 'gemini-3.8-tts',
      bgmModel: 'lyria-3.5',
      contentIdClean: true,
      forbidLipSync: true,
      totalDurationSec: Math.round(cursor * 100) / 100,
      timedBeats,
    },
  };
}
