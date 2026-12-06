import fs from 'node:fs';
import path from 'node:path';
import {
  PRICING_2026,
  VideoModelIdSchema,
  compileCleanFlowPrompt,
  sanitizeFlowPrompt,
  type AspectRatio,
  type AudioMode,
  type EpisodeFinishingConfig,
  type EpisodeStateLedger,
  type NextEpisodeTuning,
  type VideoModelId,
} from '@shared/index';
import { resolveDataPaths } from '../../db/client';
import {
  calculateBeatBarGrid,
  probeMedia,
  sanitizeSlug,
  toArtifactUrl,
  toArtifactUrlIfWithin,
} from '../../services/ffmpeg-service';
import { DualGoogleAiAdapter } from '../../services/gemini-adapter';
import type { NodeExecutionContext, NodeExecutionResult } from '../types';

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function asAspectRatio(raw: unknown): AspectRatio | null {
  if (raw === '9:16' || raw === '16:9' || raw === '1:1') return raw;
  return null;
}

function asAudioMode(raw: unknown): AudioMode | null {
  if (
    raw === 'voiceover_first' ||
    raw === 'native_dialogue_hero' ||
    raw === 'lyria_bpm_grid' ||
    raw === 'silent_broll_music'
  ) {
    return raw;
  }
  return null;
}

function asResolutionTier(raw: unknown): '360p' | '720p' | '1080p' | null {
  if (raw === '360p' || raw === '720p' || raw === '1080p') return raw;
  if (raw === '4k') return '1080p';
  return null;
}

export interface EffectiveRunContext {
  episodeId: string | null;
  episode: Record<string, unknown> | undefined;
  seriesId: string | null;
  series: Record<string, unknown> | undefined;
  channelId: string | null;
  channel: Record<string, unknown> | undefined;
  bibleId: string | null;
  bible: Record<string, unknown> | undefined;
  bibleAssets: Array<Record<string, unknown>>;
  aspectRatio: AspectRatio;
  audioMode: AudioMode;
  resolution: '360p' | '720p' | '1080p';
  videoModel: VideoModelId | null;
  centerSafeFraming: boolean;
}

/**
 * Always resolves `effectiveSeriesId`, `effectiveChannelId`, `effectiveBible`, and
 * `effectiveAspectRatio` from `run.episodeId` FIRST (falling back to `workflow.*` only
 * when `episodeId` is null). Eliminates cross-channel Visual Bible / Saigon 2099 leakage!
 */
export function resolveEffectiveRunContext(ctx: NodeExecutionContext): EffectiveRunContext {
  const episodeId = ctx.run.episodeId ?? ctx.workflow.episodeId ?? null;
  const episode = episodeId
    ? (ctx.db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as
        | Record<string, unknown>
        | undefined)
    : undefined;

  const seriesId = episode?.series_id
    ? String(episode.series_id)
    : (ctx.workflow.seriesId ?? null);
  const series = seriesId
    ? (ctx.db.prepare('SELECT * FROM series WHERE id = ?').get(seriesId) as
        | Record<string, unknown>
        | undefined)
    : undefined;

  const channelId = series?.channel_id
    ? String(series.channel_id)
    : (ctx.workflow.channelId ?? null);
  const channel = channelId
    ? (ctx.db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId) as
        | Record<string, unknown>
        | undefined)
    : undefined;

  const bibleId = series?.bible_id
    ? String(series.bible_id)
    : channelId
      ? ((
          ctx.db
            .prepare('SELECT id FROM visual_bibles WHERE channel_id = ? ORDER BY created_at ASC LIMIT 1')
            .get(channelId) as { id?: string } | undefined
        )?.id ?? null)
      : null;

  const bible = bibleId
    ? (ctx.db.prepare('SELECT * FROM visual_bibles WHERE id = ?').get(bibleId) as
        | Record<string, unknown>
        | undefined)
    : undefined;

  const bibleAssets = bibleId
    ? (ctx.db
        .prepare(
          `SELECT * FROM bible_assets
           WHERE bible_id = ?
           ORDER BY
             CASE WHEN file_path != '' THEN 0 ELSE 1 END ASC,
             CASE asset_type
               WHEN 'character' THEN 0
               WHEN 'product_plate' THEN 1
               WHEN 'location' THEN 2
               WHEN 'prop' THEN 3
               ELSE 4
             END ASC,
             created_at ASC`,
        )
        .all(bibleId) as Array<Record<string, unknown>>)
    : [];

  const defaultCaseAspect: AspectRatio =
    ctx.caseId === 'C1' || ctx.caseId === 'C4' || ctx.caseId === 'C6' ? '16:9' : '9:16';

  const aspectRatio: AspectRatio =
    asAspectRatio(ctx.launchParams.aspectRatio) ??
    asAspectRatio(series?.aspect_ratio) ??
    asAspectRatio(channel?.default_aspect_ratio) ??
    defaultCaseAspect;

  const defaultCaseAudio: AudioMode =
    ctx.caseId === 'C6' ? 'lyria_bpm_grid' : 'voiceover_first';

  const audioMode: AudioMode =
    asAudioMode(ctx.launchParams.audioMode) ??
    asAudioMode(series?.audio_mode) ??
    defaultCaseAudio;

  const centerSafeFraming =
    ctx.launchParams.masterHasCenterSafe !== undefined
      ? Boolean(ctx.launchParams.masterHasCenterSafe)
      : ctx.launchParams.centerSafeFraming !== undefined
        ? Boolean(ctx.launchParams.centerSafeFraming)
        : series?.center_safe_framing !== undefined
          ? Boolean(series.center_safe_framing)
          : true;

  const finishingCfg = episode?.finishing_config_json
    ? safeJson<Partial<EpisodeFinishingConfig> | null>(episode.finishing_config_json, null)
    : null;
  const resolution: '360p' | '720p' | '1080p' =
    asResolutionTier(ctx.node.config.resolution) ??
    asResolutionTier(ctx.launchParams.resolution) ??
    asResolutionTier(ctx.launchParams.resolutionTier) ??
    asResolutionTier(finishingCfg?.resolutionTier) ??
    '720p';

  const parsedVideoModel = VideoModelIdSchema.safeParse(ctx.launchParams.videoModel);
  const videoModel: VideoModelId | null = parsedVideoModel.success ? parsedVideoModel.data : null;

  return {
    episodeId,
    episode,
    seriesId,
    series,
    channelId,
    channel,
    bibleId,
    bible,
    bibleAssets,
    aspectRatio,
    audioMode,
    resolution,
    videoModel,
    centerSafeFraming,
  };
}

/**
 * Node #1: channel_series_trigger
 */
export async function executeChannelSeriesTrigger(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const eff = resolveEffectiveRunContext(ctx);
  const nextEpisodeTuning = eff.series
    ? safeJson<NextEpisodeTuning | null>(eff.series.next_episode_tuning_json, null)
    : null;

  ctx.log(
    `Triggered Case ${ctx.caseId} (${ctx.executionMode}) for channel="${eff.channel?.name ?? 'Default'}" episode="${eff.episode?.title ?? 'Standalone'}" (${eff.aspectRatio}).`,
  );

  return {
    status: 'completed',
    output: {
      caseId: ctx.caseId,
      channelId: eff.channelId,
      channelName: String(eff.channel?.name ?? 'FlowForge Channel'),
      seriesId: eff.seriesId,
      seriesTitle: String(eff.series?.title ?? 'Untitled Series'),
      audioMode: eff.audioMode,
      aspectRatio: eff.aspectRatio,
      centerSafeFraming: eff.centerSafeFraming,
      episodeId: eff.episodeId,
      episodeNumber: Number(eff.episode?.episode_number ?? 1),
      episodeTitle: String(
        eff.episode?.title ?? ctx.launchParams.topic ?? ctx.launchParams.projectTitle ?? 'Tập Mới',
      ),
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
  const eff = resolveEffectiveRunContext(ctx);
  const { bible, bibleAssets: assets, episode } = eff;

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
      bibleName: String(bible?.name ?? 'Default Visual Bible'),
      styleToken: sanitizeFlowPrompt(String(bible?.style_token ?? '35mm cinematic realism')),
      lightingLock: sanitizeFlowPrompt(String(bible?.lighting_lock ?? 'balanced atmospheric key light')),
      lensGrammar: sanitizeFlowPrompt(String(bible?.lens_grammar ?? '')),
      negativePromptGlobal: String(bible?.negative_prompt_global ?? 'watermark, blurry, morphing hands'),
      assets: assets.map((a) => ({
        id: String(a.id),
        name: String(a.name),
        assetType: String(a.asset_type),
        roleTag: String(a.role_tag ?? ''),
        promptToken: sanitizeFlowPrompt(String(a.prompt_token ?? '')),
        filePath: String(a.file_path ?? ''),
        previewUrl: String(a.preview_url ?? ''),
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
  const eff = resolveEffectiveRunContext(ctx);
  const { episodeId, episode, series, bible, bibleAssets } = eff;

  const triggerOut = Object.values(ctx.upstreamOutputs).find((o) => 'episodeTitle' in o) ?? {};
  const bibleOut = Object.values(ctx.upstreamOutputs).find((o) => 'stateIn' in o) ?? {};
  const tuning = triggerOut.nextEpisodeTuning as NextEpisodeTuning | null | undefined;

  const title = String(
    episode?.title ??
      ctx.launchParams.topic ??
      ctx.launchParams.projectTitle ??
      ctx.launchParams.productName ??
      series?.title ??
      'Tập Sản Xuất Mới',
  );
  const existingScript = String(episode?.script_text ?? '');
  const existingHook = String(
    (episode?.hook_text && String(episode.hook_text).trim()) ||
      ctx.launchParams.episodeHook ||
      `Ngay giây đầu tiên, ${title} đảo ngược mọi dự đoán.`,
  );

  // Case C3: Split into N Hooks + 1 Locked Honest Product Demo Body + M CTAs
  // Dynamically derived from `productName` — ZERO hardcoded coffee brand strings!
  if (mode === 'ugc_cartesian_splitter' || ctx.caseId === 'C3') {
    const productAsset = bibleAssets.find((a) => String(a.asset_type) === 'product_plate');
    const productName = String(
      (typeof ctx.launchParams.productName === 'string' && ctx.launchParams.productName.trim()) ||
        (typeof ctx.launchParams.topic === 'string' && ctx.launchParams.topic.trim()) ||
        (productAsset?.name ? String(productAsset.name) : '') ||
        (episode?.title ? String(episode.title) : '') ||
        (series?.title ? String(series.title) : '') ||
        'Sản Phẩm Chủ Lực',
    );
    const hookCount = Math.max(
      1,
      Math.min(8, Number(ctx.launchParams.hookCount ?? ctx.node.config.hookCount ?? 3)),
    );
    const ctaCount = Math.max(
      1,
      Math.min(4, Number(ctx.launchParams.ctaCount ?? ctx.node.config.ctaCount ?? 2)),
    );

    const hookAngles = [
      `Cận cảnh 3 giây đầu với ${productName}: chi tiết thiết kế nổi bật ngay trên bàn làm việc.`,
      `So sánh trực quan trước và sau khi đặt ${productName} vào không gian sử dụng hằng ngày.`,
      `Góc quay cận bề mặt ${productName} dưới ánh sáng studio tự nhiên, sắc nét từng đường nét.`,
      `Thao tác cầm nắm và sử dụng ${productName} gọn gàng chỉ trong vài giây đầu tiên.`,
      `Mở hộp ${productName} trên nền bàn tối giản, phô bày trọn vẹn dáng vẻ nguyên bản.`,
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
          ? `Xem chi tiết thông số & ưu đãi chính hãng của ${productName} tại giỏ hàng góc trái. #Ad`
          : `Đặt mua ${productName} chính hãng giao nhanh ngay hôm nay. #Ad`,
    }));

    const cleanBodyPrompt = compileCleanFlowPrompt({
      aspectRatio: eff.aspectRatio,
      cameraMovement: 'dolly_in',
      subject: productName,
      action: 'clean honest studio showcase with smooth subtle light sweep keeping front packaging facing camera',
      environment: 'minimalist modern studio tabletop with crisp natural reflections',
      lighting: String(bible?.lighting_lock ?? 'soft directional studio key light with crisp rim highlights'),
      styleToken: String(bible?.style_token ?? 'clean commercial macro cinematography, 85mm shallow depth of field'),
      audioMode: 'voiceover_first',
      productPlateLocked: true,
      centerSafeFraming: eff.centerSafeFraming,
    });

    const lockedProductBody = {
      id: 'locked_body_1',
      testimonialStyle: 'honest_product_demo',
      narration: `Giới thiệu trung thực sản phẩm ${productName}: giữ nguyên thiết kế và bao bì chính hãng, tối ưu trải nghiệm sử dụng hằng ngày.`,
      promptDirective: cleanBodyPrompt,
      durationSec: 3,
    };

    ctx.log(
      `Split C3 UGC campaign for "${productName}" into ${hooks.length} Hooks × 1 Locked Product Body (honest_product_demo) × ${ctas.length} CTAs = ${hooks.length * ctas.length} variants.`,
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

  // Standard / Serialized / Audio-First / Previz Script Generation (up to 8 beats!)
  const requestedBeats = Math.max(
    3,
    Math.min(8, Number(ctx.launchParams.shotCount ?? ctx.node.config.shotCount ?? 5) || 5),
  );
  const charNames = bibleAssets
    .filter((a) => String(a.asset_type) === 'character')
    .map((a) => String(a.name).split('—')[0]?.trim())
    .filter((n): n is string => Boolean(n));
  const leadName = charNames[0] ?? 'nhân vật chính';
  const locAsset = bibleAssets.find((a) => String(a.asset_type) === 'location');
  const locName = locAsset ? String(locAsset.name) : String(series?.title ?? title);

  const baseScript =
    existingScript.trim().length > 20
      ? existingScript.trim()
      : [
          existingHook,
          `Giữa bối cảnh ${locName}, ${leadName} đối mặt trực diện với bước ngoặt bất ngờ của "${title}".`,
          series?.premise
            ? String(series.premise).trim()
            : `Mỗi chi tiết nhỏ trong "${title}" đẩy nhịp căng thẳng lên đỉnh điểm không thể lùi bước.`,
          `Khoảnh khắc đối đầu quyết định mở ra manh mối cuối cùng dẫn thẳng sang tập tiếp theo.${
            tuning ? ` (${tuning.hookPacingAdjustment})` : ''
          }`,
        ]
          .filter(Boolean)
          .join(' ');

  const sentences = baseScript
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const epNum = Number(episode?.episode_number ?? triggerOut.episodeNumber ?? 1);
  let beats = (sentences.length > 0 ? sentences : [baseScript])
    .slice(0, Math.min(8, Math.max(requestedBeats, sentences.length)))
    .map((text, idx) => ({
      beatIndex: idx + 1,
      shotCode: `E${String(epNum).padStart(2, '0')}-B${String(idx + 1).padStart(2, '0')}`,
      narration: text,
      visualHint: '',
      estimatedDurationSec: Math.max(
        2,
        Math.min(8, Math.round((text.split(/\s+/).length / 2.3) * 10) / 10),
      ),
    }));

  // Optional live Gemini enrichment when GEMINI_API_KEY is configured and mode is live/hybrid
  const adapter = new DualGoogleAiAdapter(ctx.dataDir);
  if (
    ctx.executionMode !== 'dry_run' &&
    !ctx.launchParams.preserveExistingShots &&
    adapter.getCredentialStatus().hasGeminiApiKey
  ) {
    const liveRes = await adapter.generateJsonLive<{
      beats?: Array<{ narration?: string; visualHint?: string; estimatedDurationSec?: number }>;
    }>({
      systemInstruction:
        'You are a concise Vietnamese short-film story director. Return JSON with key "beats": array of objects {narration (Vietnamese), visualHint (vivid English cinematic visual action, zero snake_case tokens), estimatedDurationSec (number 3-8)}.',
      prompt: `Break "${title}" (${ctx.caseId}, aspect ${eff.aspectRatio}, ${requestedBeats} beats) into vivid cinematic beats. Characters: ${charNames.join(', ') || 'Lead'}. Setting: ${locName}. Base script: ${baseScript}`,
      temperature: 0.5,
    });
    if (liveRes.ok && Array.isArray(liveRes.data?.beats) && liveRes.data.beats.length > 0) {
      beats = liveRes.data.beats.slice(0, 8).map((b, idx) => ({
        beatIndex: idx + 1,
        shotCode: `E${String(epNum).padStart(2, '0')}-B${String(idx + 1).padStart(2, '0')}`,
        narration: String(b.narration ?? beats[idx]?.narration ?? baseScript).trim(),
        visualHint: sanitizeFlowPrompt(String(b.visualHint ?? '')),
        estimatedDurationSec: Math.max(
          2,
          Math.min(8, Number(b.estimatedDurationSec ?? beats[idx]?.estimatedDurationSec ?? 4)),
        ),
      }));
      ctx.log(`Enriched ${beats.length} story beats via live Gemini (${liveRes.modelUsed}).`);
    }
  }

  const prevState = bibleOut.stateIn as EpisodeStateLedger | null | undefined;
  const nextEpNumber = Number(episode?.episode_number ?? (prevState?.episodeNumber ?? 0) + 1);
  // Preserve rich existing `state_out_json` (e.g. from Autopilot commit) instead of clobbering it with empty arrays!
  const existingStateOut = episode?.state_out_json
    ? safeJson<EpisodeStateLedger | null>(episode.state_out_json, null)
    : null;
  const preservedChars =
    existingStateOut && Array.isArray(existingStateOut.characters) && existingStateOut.characters.length > 0
      ? existingStateOut.characters
      : (prevState?.characters ?? []);
  const preservedThreads =
    existingStateOut &&
    Array.isArray(existingStateOut.activePlotThreads) &&
    existingStateOut.activePlotThreads.length > 0
      ? existingStateOut.activePlotThreads
      : [
          ...(prevState?.activePlotThreads ?? []),
          {
            id: `pt_ep_${nextEpNumber}`,
            summary: `Diễn biến mở khóa từ tập ${nextEpNumber}: ${title}`,
            status: 'escalated' as const,
          },
        ];
  const preservedFacts =
    existingStateOut &&
    Array.isArray(existingStateOut.continuityFacts) &&
    existingStateOut.continuityFacts.length > 0
      ? existingStateOut.continuityFacts
      : [
          ...(prevState?.continuityFacts ?? []),
          `Tập ${nextEpNumber} hoàn tất kịch bản với ${beats.length} beat chuẩn hóa.`,
        ];
  const stateOutDraft: EpisodeStateLedger = {
    episodeNumber: existingStateOut?.episodeNumber ?? nextEpNumber,
    worldStateSummary:
      existingStateOut?.worldStateSummary?.trim() ||
      `Sau diễn biến "${title}", mạch xung đột chính tiếp tục leo thang sang tập ${nextEpNumber + 1}.`,
    characters: preservedChars,
    activePlotThreads: preservedThreads,
    continuityFacts: preservedFacts,
    cliffhangerHook:
      existingStateOut?.cliffhangerHook?.trim() ||
      beats[beats.length - 1]?.narration ||
      existingHook,
    ...(existingStateOut?.finalFramePath ? { finalFramePath: existingStateOut.finalFramePath } : {}),
    ...(existingStateOut?.finalFrameUrl ? { finalFrameUrl: existingStateOut.finalFrameUrl } : {}),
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
 * HONEST DRY-RUN BOUNDARY: Generates real WAV/MP3 via Gemini 3.8 TTS / Lyria 3.5 when
 * `GEMINI_API_KEY` is configured (in live_api or hybrid_flow_bridge). In Dry-Run or when
 * no key is set, reports `dryRun: true, audioGenerated: false, estimatedCostUsd: 0` (NEVER fake cost!).
 */
export async function executeAudioTtsBgmEngine(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const mode = String(ctx.node.config.mode ?? 'voiceover_first');
  const eff = resolveEffectiveRunContext(ctx);
  const scriptOut = Object.values(ctx.upstreamOutputs).find((o) => Array.isArray(o.beats)) ?? {};
  const epTitle = String(eff.episode?.title ?? ctx.launchParams.topic ?? 'Tập Mới');
  const beats = (scriptOut.beats as Array<{
    beatIndex: number;
    shotCode?: string;
    narration: string;
    visualHint?: string;
    estimatedDurationSec: number;
  }>) ?? [
    { beatIndex: 1, narration: `Mở đầu nhịp hình ảnh cho ${epTitle}.`, estimatedDurationSec: 3 },
    { beatIndex: 2, narration: `Cao trào chuyển cảnh theo tiết tấu của ${epTitle}.`, estimatedDurationSec: 3 },
    { beatIndex: 3, narration: `Cú chốt hình ảnh ấn tượng khép lại ${epTitle}.`, estimatedDurationSec: 3 },
  ];

  const adapter = new DualGoogleAiAdapter(ctx.dataDir);
  const hasGeminiKey = adapter.getCredentialStatus().hasGeminiApiKey;
  const { artifactsDir } = resolveDataPaths(ctx.dataDir);

  if (mode === 'lyria_bpm_grid' || ctx.caseId === 'C6') {
    const bpm = Number(ctx.launchParams.bpm ?? ctx.node.config.bpm ?? 124);
    const beatsPerBar = Number(ctx.launchParams.beatsPerBar ?? ctx.node.config.beatsPerBar ?? 4);
    const durationSec = Math.max(8, Number(ctx.launchParams.durationSec ?? 16));
    const grid = calculateBeatBarGrid({ bpm, beatsPerBar, durationSec });

    const existingBgmPath =
      eff.episode?.bgm_path && fs.existsSync(String(eff.episode.bgm_path))
        ? String(eff.episode.bgm_path)
        : null;

    if (hasGeminiKey && ctx.executionMode !== 'dry_run' && !existingBgmPath) {
      const bgmPrompt = String(
        ctx.launchParams.bgmPrompt ??
          eff.bible?.audio_theme ??
          `Cinematic instrumental trailer soundtrack for ${epTitle}`,
      );
      const lyriaRes = await adapter.generateLyriaBgmLive({ prompt: bgmPrompt, bpm });
      if (lyriaRes.ok && lyriaRes.audioBuffer) {
        const audioDir = path.join(artifactsDir, 'audio', sanitizeSlug(eff.episodeId ?? ctx.run.id));
        fs.mkdirSync(audioDir, { recursive: true });
        const bgmPath = path.join(audioDir, `bgm_lyria_${Date.now()}${lyriaRes.extension}`);
        fs.writeFileSync(bgmPath, lyriaRes.audioBuffer);
        const bgmUrl = toArtifactUrl(artifactsDir, bgmPath);
        if (eff.episodeId) {
          ctx.db
            .prepare('UPDATE episodes SET bgm_path = ?, updated_at = ? WHERE id = ?')
            .run(bgmPath, new Date().toISOString(), eff.episodeId);
        }
        ctx.log(
          `Generated real Lyria 3.5 BGM (${grid.bpm} BPM, ${grid.bars.length} bars, $${lyriaRes.estimatedCostUsd.toFixed(4)}).`,
        );
        return {
          status: 'completed',
          estimatedCostUsd: lyriaRes.estimatedCostUsd,
          artifacts: [
            {
              kind: 'audio',
              label: `Lyria 3.5 BGM (${grid.bpm} BPM)`,
              path: bgmPath,
              url: bgmUrl,
            },
          ],
          output: {
            mode: 'lyria_bpm_grid',
            bgmModel: lyriaRes.modelUsed ?? 'lyria-3.5',
            dryRun: false,
            audioGenerated: true,
            bgmPath,
            bgmUrl,
            contentIdClean: true,
            forbidBackgroundMusicInVideo: true,
            beatGrid: grid,
          },
        };
      }
      ctx.log(
        `Lyria 3.5 live BGM unavailable (${lyriaRes.error ?? 'error'}) — returning honest dry-run beat-bar grid ($0.00).`,
      );
    }

    ctx.log(
      `Computed deterministic beat-bar grid (${grid.bpm} BPM, ${grid.beatsPerBar} beats/bar, ${grid.secondsPerBar}s/bar, ${grid.bars.length} bars; dryRun=${!existingBgmPath}, $0.00 billed).`,
    );

    return {
      status: 'completed',
      estimatedCostUsd: 0,
      output: {
        mode: 'lyria_bpm_grid',
        bgmModel: 'lyria-3.5',
        dryRun: !existingBgmPath,
        audioGenerated: false,
        bgmPath: existingBgmPath,
        bgmUrl: toArtifactUrlIfWithin(artifactsDir, existingBgmPath),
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

  // Collect real Vietnamese narration from shots / episode / beats
  let narrationText = '';
  if (eff.episodeId) {
    const shotNarrRows = ctx.db
      .prepare('SELECT narration_vi FROM shots WHERE episode_id = ? ORDER BY shot_index ASC')
      .all(eff.episodeId) as Array<{ narration_vi?: string | null }>;
    const joinedShotNarr = shotNarrRows
      .map((r) => String(r.narration_vi ?? '').trim())
      .filter(Boolean)
      .join(' ');
    if (joinedShotNarr) narrationText = joinedShotNarr;
  }
  if (!narrationText) {
    narrationText =
      String(eff.episode?.script_text ?? '').trim() ||
      beats
        .map((b) => String(b.narration ?? '').trim())
        .filter(Boolean)
        .join(' ');
  }

  const existingVoPath =
    eff.episode?.voiceover_path && fs.existsSync(String(eff.episode.voiceover_path))
      ? String(eff.episode.voiceover_path)
      : null;

  // Generate REAL Vietnamese WAV via Gemini 3.8 TTS when GEMINI_API_KEY is configured and narration exists
  if (hasGeminiKey && narrationText.length > 0 && ctx.executionMode !== 'dry_run' && !existingVoPath) {
    const voiceName = String(ctx.launchParams.voiceName ?? ctx.node.config.voiceName ?? 'Kore');
    const ttsRes = await adapter.generateVietnameseVoiceoverLive({
      text: narrationText,
      voiceName,
    });
    if (ttsRes.ok && ttsRes.audioBuffer) {
      const audioDir = path.join(artifactsDir, 'audio', sanitizeSlug(eff.episodeId ?? ctx.run.id));
      fs.mkdirSync(audioDir, { recursive: true });
      const voPath = path.join(audioDir, `voiceover_tts_${Date.now()}.wav`);
      fs.writeFileSync(voPath, ttsRes.audioBuffer);
      const voUrl = toArtifactUrl(artifactsDir, voPath);
      let realDurationSec = Math.round(cursor * 100) / 100;
      try {
        const meta = await probeMedia(voPath);
        if (meta.durationSec > 0) realDurationSec = meta.durationSec;
      } catch {
        // keep estimated timeline cursor
      }
      if (eff.episodeId) {
        const now = new Date().toISOString();
        ctx.db
          .prepare(
            'UPDATE episodes SET voiceover_path = ?, voiceover_config_json = ?, updated_at = ? WHERE id = ?',
          )
          .run(
            voPath,
            JSON.stringify({
              voiceName,
              multiSpeaker: false,
              modelUsed: ttsRes.modelUsed,
              source: 'gemini_tts',
              durationSec: realDurationSec,
              updatedAt: now,
            }),
            now,
            eff.episodeId,
          );
      }
      ctx.log(
        `Generated real Vietnamese WAV voiceover via ${ttsRes.modelUsed} (${realDurationSec}s, $${ttsRes.estimatedCostUsd.toFixed(4)}).`,
      );
      return {
        status: 'completed',
        estimatedCostUsd: ttsRes.estimatedCostUsd,
        artifacts: [
          {
            kind: 'audio',
            label: `Vietnamese Voiceover (${ttsRes.modelUsed}, ${realDurationSec}s)`,
            path: voPath,
            url: voUrl,
          },
        ],
        output: {
          mode: 'voiceover_first',
          dryRun: false,
          audioGenerated: true,
          voiceoverPath: voPath,
          voiceoverUrl: voUrl,
          ttsModel: ttsRes.modelUsed ?? 'gemini-3.8-flash-tts',
          bgmModel: 'lyria-3.5',
          contentIdClean: true,
          forbidLipSync: true,
          totalDurationSec: realDurationSec,
          timedBeats,
        },
      };
    }
    ctx.log(
      `Gemini TTS live call did not return audio (${ttsRes.error ?? 'error'}) — falling back honestly to dry-run timing ($0.00).`,
    );
  }

  ctx.log(
    `Locked voiceover_first audio timeline (${timedBeats.length} beats, ${cursor.toFixed(1)}s total; dryRun=${!existingVoPath}, audioGenerated=false, $0.00 billed).`,
  );

  return {
    status: 'completed',
    estimatedCostUsd: 0,
    output: {
      mode: 'voiceover_first',
      dryRun: !existingVoPath,
      audioGenerated: false,
      voiceoverPath: existingVoPath,
      voiceoverUrl: toArtifactUrlIfWithin(artifactsDir, existingVoPath),
      ttsModel: 'gemini-3.8-flash-tts',
      bgmModel: 'lyria-3.5',
      contentIdClean: true,
      forbidLipSync: true,
      totalDurationSec: Math.round(cursor * 100) / 100,
      timedBeats,
    },
  };
}
