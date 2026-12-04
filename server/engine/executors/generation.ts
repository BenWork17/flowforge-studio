import crypto from 'node:crypto';
import path from 'node:path';
import {
  PRICING_2026,
  validateShotParameters,
  type AspectRatio,
  type AudioMode,
  type CameraMovement,
  type ExecutionArtifact,
  type Resolution,
  type ShotOperationMode,
  type ShotPromptDna,
  type VideoModelId,
} from '@shared/index';
import { resolveDataPaths } from '../../db/client';
import {
  generateDemoContactSheetGrid,
  generateSampleTake,
  sanitizeSlug,
  sliceContactSheetGrid,
  toArtifactUrl,
  toArtifactUrlIfWithin,
} from '../../services/ffmpeg-service';
import { DualGoogleAiAdapter } from '../../services/gemini-adapter';
import type { NodeExecutionContext, NodeExecutionResult } from '../types';

/**
 * Node #4: contact_sheet_keyframer
 * Generates real 2x2 / 3x3 Contact Sheet PNG + local FFmpeg `-vf crop` tiles!
 */
export async function executeContactSheetKeyframer(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const mode = String(ctx.node.config.mode ?? 'contact_sheet_2x2');
  const gridLayout: '2x2' | '3x3' =
    mode === 'contact_sheet_3x3' || ctx.launchParams.contactSheetGrid === '3x3' ? '3x3' : '2x2';

  const { artifactsDir } = resolveDataPaths(ctx.dataDir);
  const outDir = path.join(artifactsDir, 'runs', sanitizeSlug(ctx.run.id), 'contact_sheet');
  const gridPath = path.join(outDir, `${sanitizeSlug(ctx.node.id)}_${gridLayout}.png`);

  const subjectLabel =
    mode === 'product_keyframe'
      ? String(ctx.launchParams.productName ?? 'Locked Product Plate')
      : mode === 'paired_start_end'
        ? `${ctx.caseId} Paired Start-End Frames`
        : `${ctx.caseId} Contact Sheet ${gridLayout}`;

  const grid = await generateDemoContactSheetGrid({
    outPngPath: gridPath,
    gridLayout,
    subjectLabel,
  });

  const tileLabels =
    mode === 'paired_start_end'
      ? ['Shot 1 Start', 'Shot 1 End', 'Shot 2 Start', 'Shot 2 End']
      : mode === 'product_keyframe'
        ? ['Product Hero Front', 'Condensation Macro', 'Tabletop Context', 'Clean Packshot']
        : undefined;

  const tiles = await sliceContactSheetGrid({
    sourceImagePath: grid.gridPath,
    outputDir: outDir,
    prefix: `${ctx.node.id}_${gridLayout}`,
    gridLayout,
    tileLabels,
  });

  const artifacts: ExecutionArtifact[] = [
    {
      kind: 'image',
      label: `Contact Sheet (${gridLayout})`,
      path: grid.gridPath,
      url: toArtifactUrl(artifactsDir, grid.gridPath),
    },
    ...tiles.map((t) => ({
      kind: 'image' as const,
      label: `Tile ${t.index + 1}: ${t.label}`,
      path: t.filePath,
      url: toArtifactUrl(artifactsDir, t.filePath),
    })),
  ];

  const imageModel = String(
    ctx.node.config.imageModel ??
      (mode === 'product_keyframe' ? 'gemini-3.1-flash-image' : 'nano-banana-2.1'),
  );
  const unitPrice =
    imageModel === 'gemini-3.1-flash-image'
      ? PRICING_2026.geminiDeveloperApi.imagePer1kUsd['gemini-3.1-flash-image']
      : PRICING_2026.geminiDeveloperApi.imagePer1kUsd['nano-banana-2.1'];

  ctx.log(
    `Generated ${gridLayout} contact sheet (${imageModel}) and sliced ${tiles.length} real PNG tiles via local FFmpeg crop (Veo max 3 refs / Omni max 6 refs).`,
  );

  return {
    status: 'completed',
    estimatedCostUsd: unitPrice,
    artifacts,
    output: {
      mode,
      gridLayout,
      imageModel,
      packagingLocked: mode === 'product_keyframe',
      forbid360Spin: mode === 'product_keyframe',
      gridPath: grid.gridPath,
      gridUrl: toArtifactUrl(artifactsDir, grid.gridPath),
      tiles: tiles.map((t) => ({
        index: t.index,
        label: t.label,
        path: t.filePath,
        url: toArtifactUrl(artifactsDir, t.filePath),
      })),
    },
  };
}

/**
 * Node #5: shot_prompt_director
 * Compiles structured JSON Prompt DNA + runs Pre-Flight Hard Validator.
 */
export async function executeShotPromptDirector(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const mode = String(ctx.node.config.mode ?? 'standard_shotlist');
  const upstreamList = Object.values(ctx.upstreamOutputs);
  const scriptOut = upstreamList.find((o) => Array.isArray(o.beats)) ?? {};
  const audioOut = upstreamList.find((o) => Array.isArray(o.timedBeats) || 'beatGrid' in o) ?? {};
  const bibleOut = upstreamList.find((o) => 'styleToken' in o) ?? {};

  const beats = (audioOut.timedBeats ??
    scriptOut.beats ?? [
      { beatIndex: 1, shotCode: `${ctx.caseId}-SH01`, narration: 'Cảnh mở đầu thiết lập bối cảnh.', durationSec: 2.5 },
      { beatIndex: 2, shotCode: `${ctx.caseId}-SH02`, narration: 'Cảnh cao trào giữ liên tục nhân vật.', durationSec: 2.5 },
    ]) as Array<{ beatIndex?: number; shotCode?: string; narration?: string; durationSec?: number; estimatedDurationSec?: number }>;

  const styleToken = String(bibleOut.styleToken ?? '35mm cinematic anamorphic realism');
  const lightingLock = String(bibleOut.lightingLock ?? 'atmospheric cinematic key light');
  const negativePrompt = String(bibleOut.negativePromptGlobal ?? 'watermark, blurry, morphing hands');

  const isBeatSync = mode === 'beat_locked_muted' || ctx.caseId === 'C6';
  const operationMode: ShotOperationMode = isBeatSync
    ? 'first_last_frame'
    : 'ingredients_to_video';
  const modelId: VideoModelId =
    ctx.caseId === 'C1'
      ? 'veo-3.1-lite-generate-001'
      : ctx.caseId === 'C6'
        ? 'veo-3.1-fast-generate-001'
        : 'gemini-omni-1.2-flash';
  const audioMode: AudioMode = isBeatSync ? 'lyria_bpm_grid' : 'voiceover_first';
  const aspectRatio: AspectRatio =
    ctx.caseId === 'C1' || ctx.caseId === 'C4' || ctx.caseId === 'C6' ? '16:9' : '9:16';

  const compiledShots: Array<{
    shotCode: string;
    modelId: VideoModelId;
    operationMode: ShotOperationMode;
    aspectRatio: AspectRatio;
    resolution: Resolution;
    durationSec: number;
    audioMode: AudioMode;
    cameraMovement: CameraMovement;
    referenceAssetCount: number;
    hasLastFrame: boolean;
    productPlateLocked: boolean;
    promptDna: ShotPromptDna;
  }> = [];

  const now = new Date().toISOString();

  for (let i = 0; i < Math.min(3, beats.length); i++) {
    const beat = beats[i]!;
    const shotCode = beat.shotCode ?? `${ctx.caseId}-SH${String(i + 1).padStart(2, '0')}`;
    const camera: CameraMovement = i % 2 === 0 ? 'dolly_in' : 'pan_right';
    const audioDirective = isBeatSync
      ? 'No background music, muted ambience only (synced to Lyria 3.5 master track)'
      : 'Ambient SFX only, no spoken dialogue or lip movement (voiceover_first TTS track)';
    const durationSec = Math.max(2, Math.min(8, Number(beat.durationSec ?? beat.estimatedDurationSec ?? 2.5)));

    const promptDna: ShotPromptDna = {
      subject: `Primary visual subject for ${shotCode}`,
      action: beat.narration ?? 'Cinematic visual progression matching episode beat',
      environment: 'Locked scene location from Visual Bible with center-safe framing',
      camera,
      lighting: lightingLock,
      styleToken,
      audioDirective,
      negativePrompt,
      compiledPrompt: `${styleToken}, ${camera} shot: ${beat.narration ?? 'cinematic beat'}. Lighting: ${lightingLock}. ${audioDirective}.`,
      compiledAt: now,
    };

    // Enforce Pre-Flight Hard Validator (respecting Veo ref+lastFrame mutual exclusion!)
    const refCount = operationMode === 'first_last_frame' ? 0 : 2;
    const hasLastFrame = operationMode === 'first_last_frame';
    const validation = validateShotParameters({
      caseId: ctx.caseId,
      modelId,
      operationMode,
      aspectRatio,
      resolution: modelId === 'veo-3.1-lite-generate-001' ? '720p' : '720p',
      durationSec,
      audioMode,
      cameraMovement: camera,
      referenceAssetCount: refCount,
      hasLastFrame,
      extendStepCount: 0,
      productPlateLocked: false,
      promptText: promptDna.compiledPrompt,
    });

    if (!validation.valid) {
      const errSummary = validation.issues
        .filter((x) => x.severity === 'error')
        .map((x) => `[${x.code}] ${x.message}`)
        .join('; ');
      return {
        status: 'failed',
        errorMessage: `Pre-Flight Validator blocked shot ${shotCode}: ${errSummary}`,
      };
    }

    compiledShots.push({
      shotCode,
      modelId,
      operationMode,
      aspectRatio,
      resolution: '720p',
      durationSec,
      audioMode,
      cameraMovement: camera,
      referenceAssetCount: refCount,
      hasLastFrame,
      productPlateLocked: false,
      promptDna,
    });
  }

  ctx.log(
    `Compiled & validated ${compiledShots.length} shots (${operationMode}, ${modelId}, ${audioMode}) with 0 hard Veo/FTC errors.`,
  );

  return {
    status: 'completed',
    output: {
      mode,
      shotCount: compiledShots.length,
      shots: compiledShots,
    },
  };
}

/**
 * Node #7: api_video_generator
 * ALWAYS runs `validateShotParameters` internally (per Critic M1 Hardening #3 —
 * guarantees C3 `c3_gen_body` enforces Zero-Redescription & forbids rapid 360° spin
 * even when connected directly after `contact_sheet_keyframer`!).
 */
export async function executeApiVideoGenerator(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const mode = String(ctx.node.config.mode ?? 'omni_master_720p_1080p');
  const branchRole = String(ctx.node.config.branchRole ?? 'standard');
  const modelId = (ctx.node.config.modelId as VideoModelId) ?? 'gemini-omni-1.2-flash';
  const resolution = (ctx.node.config.resolution as Resolution) ?? (mode === 'omni_proxy_360p' ? '360p' : '720p');

  const { artifactsDir } = resolveDataPaths(ctx.dataDir);
  const outDir = path.join(artifactsDir, 'runs', sanitizeSlug(ctx.run.id), sanitizeSlug(ctx.node.id));
  const adapter = new DualGoogleAiAdapter(ctx.dataDir);

  const upstreamList = Object.values(ctx.upstreamOutputs);
  const splitOut = upstreamList.find((o) => Array.isArray(o.hooks)) ?? {};
  const directorOut = upstreamList.find((o) => Array.isArray(o.shots)) ?? {};
  const kfOut = upstreamList.find((o) => 'packagingLocked' in o) ?? {};
  const gateOut = upstreamList.find((o) => 'pass2Strategy' in o) ?? {};

  const pass2Strategy = String(
    gateOut.pass2Strategy ?? ctx.launchParams.pass2Strategy ?? ctx.node.config.pass2Strategy ?? 'omni_standalone_upscale',
  );

  const generatedClips: Array<{
    id: string;
    label: string;
    role: string;
    path: string;
    url: string;
    lastFramePath: string | null;
    lastFrameUrl: string | null;
    durationSec: number;
    resolution: Resolution;
    modelId: VideoModelId;
    estimatedCostUsd: number;
  }> = [];
  const artifacts: ExecutionArtifact[] = [];
  let totalCostUsd = 0;

  // Build shot list for this generator node
  const jobs: Array<{
    id: string;
    label: string;
    prompt: string;
    aspectRatio: AspectRatio;
    durationSec: number;
    camera: CameraMovement;
    productPlateLocked: boolean;
    operationMode: ShotOperationMode;
    refCount: number;
    hasLastFrame: boolean;
    audioMode: AudioMode;
  }> = [];

  if (branchRole === 'ugc_hooks') {
    const hooks = (splitOut.hooks as Array<{ id: string; hookText: string; durationSec?: number }>) ?? [
      { id: 'hook_1', hookText: 'Hook 1 — Cận cảnh mở nắp sản phẩm', durationSec: 2 },
      { id: 'hook_2', hookText: 'Hook 2 — Rót đá viên ánh sáng studio', durationSec: 2 },
    ];
    for (const h of hooks.slice(0, 5)) {
      jobs.push({
        id: h.id,
        label: `C3 ${h.id.toUpperCase()}`,
        prompt: `${h.hookText}. Ambient SFX only, no spoken dialogue or lip movement.`,
        aspectRatio: '9:16',
        durationSec: Math.min(3, h.durationSec ?? 2),
        camera: 'dolly_in',
        productPlateLocked: false,
        operationMode: 'text_to_video',
        refCount: 0,
        hasLastFrame: false,
        audioMode: 'voiceover_first',
      });
    }
  } else if (branchRole === 'ugc_locked_body') {
    const customCamera = (ctx.node.config.cameraMovement as CameraMovement) ?? 'dolly_in';
    const customPrompt =
      typeof ctx.node.config.bodyPromptOverride === 'string'
        ? ctx.node.config.bodyPromptOverride
        : 'Exact locked product from product_plate reference image, preserve original packaging unmodified, slow dolly_in across chilled studio tabletop, ambient SFX only, no spoken dialogue.';
    jobs.push({
      id: 'locked_body_1',
      label: 'C3 LOCKED PRODUCT BODY',
      prompt: customPrompt,
      aspectRatio: '9:16',
      durationSec: 2.5,
      camera: customCamera,
      productPlateLocked: Boolean(kfOut.packagingLocked ?? true),
      operationMode: 'ingredients_to_video',
      refCount: 1,
      hasLastFrame: false,
      audioMode: 'voiceover_first',
    });
  } else if (Array.isArray(directorOut.shots) && directorOut.shots.length > 0) {
    for (const s of directorOut.shots as Array<Record<string, unknown>>) {
      const dna = (s.promptDna ?? {}) as Record<string, unknown>;
      jobs.push({
        id: String(s.shotCode ?? `shot_${jobs.length + 1}`),
        label: String(s.shotCode ?? `SHOT ${jobs.length + 1}`),
        prompt: String(dna.compiledPrompt ?? 'Cinematic AI shot, ambient SFX only, no spoken dialogue.'),
        aspectRatio: (s.aspectRatio as AspectRatio) ?? '16:9',
        durationSec: Math.min(3, Number(s.durationSec ?? 2)),
        camera: (s.cameraMovement as CameraMovement) ?? 'dolly_in',
        productPlateLocked: Boolean(s.productPlateLocked ?? false),
        operationMode: (s.operationMode as ShotOperationMode) ?? 'ingredients_to_video',
        refCount: Number(s.referenceAssetCount ?? 0),
        hasLastFrame: Boolean(s.hasLastFrame ?? false),
        audioMode: (s.audioMode as AudioMode) ?? 'voiceover_first',
      });
    }
  } else {
    jobs.push({
      id: `${ctx.node.id}_clip_1`,
      label: `${ctx.caseId} ${mode === 'omni_standalone_upscale' ? 'MASTER 1080P' : 'CLIP 1'}`,
      prompt: `Cinematic ${ctx.caseId} sequence (${pass2Strategy}), ambient SFX only, no spoken dialogue.`,
      aspectRatio: ctx.caseId === 'C4' || ctx.caseId === 'C1' || ctx.caseId === 'C6' ? '16:9' : '9:16',
      durationSec: 2.5,
      camera: 'dolly_in',
      productPlateLocked: false,
      operationMode: mode === 'omni_standalone_upscale' ? 'standalone_upscale' : 'text_to_video',
      refCount: 0,
      hasLastFrame: false,
      audioMode: 'voiceover_first',
    });
  }

  const colors = ['0x0f172a', '0x164e63', '0x312e81', '0x3f1d38', '0x14532d'];

  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i]!;

    // MANDATORY runtime Pre-Flight Hard Validator inside api_video_generator!
    const validation = validateShotParameters({
      caseId: ctx.caseId,
      modelId,
      operationMode: job.operationMode,
      aspectRatio: job.aspectRatio,
      resolution,
      durationSec: job.durationSec,
      audioMode: job.audioMode,
      cameraMovement: job.camera,
      referenceAssetCount: job.refCount,
      hasLastFrame: job.hasLastFrame,
      extendStepCount: Number(ctx.node.config.extendStepCount ?? 0),
      sourceAspectRatio: ctx.node.config.sourceAspectRatio as AspectRatio | undefined,
      productPlateLocked: job.productPlateLocked,
      promptText: job.prompt,
    });

    if (!validation.valid) {
      const errMsg = validation.issues
        .filter((x) => x.severity === 'error')
        .map((x) => `[${x.code}] ${x.message}`)
        .join('; ');
      return {
        status: 'failed',
        errorMessage: `api_video_generator blocked "${job.id}": ${errMsg}`,
      };
    }

    const outMp4 = path.join(outDir, `${sanitizeSlug(job.id)}.mp4`);
    const outLastPng = path.join(outDir, `${sanitizeSlug(job.id)}_last_frame.png`);

    let usedLive = false;
    if (ctx.executionMode === 'live_api') {
      const liveRes = await adapter.generateVideoLiveIfConfigured({
        modelId,
        prompt: job.prompt,
        aspectRatio: job.aspectRatio,
        resolution,
        durationSec: job.durationSec,
        outMp4Path: outMp4,
      });
      usedLive = liveRes.usedLiveApi;
      ctx.log(`[${job.id}] ${liveRes.note}`);
    }

    if (!usedLive) {
      const sampleTier: '360p' | '720p' | '1080p' =
        mode === 'omni_standalone_upscale' || mode === 'veo_standard_master'
          ? '720p'
          : resolution === '360p'
            ? '360p'
            : '360p';
      await generateSampleTake({
        outPath: outMp4,
        label: job.label,
        subLabel: `${modelId} | ${resolution} | ${ctx.executionMode}`,
        aspectRatio: job.aspectRatio,
        resolutionTier: sampleTier,
        durationSec: job.durationSec,
        backgroundColor: colors[i % colors.length],
        toneHz: 330 + i * 55,
        extractLastFramePath: outLastPng,
      });
    }

    const rate = resolvePerSecCost(modelId, resolution);
    const pass2Mult =
      mode === 'omni_standalone_upscale'
        ? pass2Strategy === 'veo_keyframe_rerender'
          ? PRICING_2026.vertexAiGa.crossModelPass2RerollMultiplier
          : PRICING_2026.geminiDeveloperApi.omniStandaloneUpscaleRerollMultiplier
        : 1.0;
    const clipCost = Math.round(job.durationSec * rate * pass2Mult * 1000) / 1000;
    totalCostUsd += clipCost;

    const url = toArtifactUrl(artifactsDir, outMp4);
    const lastFrameUrl = toArtifactUrl(artifactsDir, outLastPng);

    generatedClips.push({
      id: job.id,
      label: job.label,
      role: branchRole,
      path: outMp4,
      url,
      lastFramePath: outLastPng,
      lastFrameUrl,
      durationSec: job.durationSec,
      resolution,
      modelId,
      estimatedCostUsd: clipCost,
    });

    artifacts.push({ kind: 'video', label: `${job.label} (${resolution})`, path: outMp4, url });
    artifacts.push({ kind: 'image', label: `${job.label} Last Frame`, path: outLastPng, url: lastFrameUrl });
  }

  ctx.log(
    `Generated ${generatedClips.length} real video clip(s) (${branchRole}, ${modelId} ${resolution}, est. $${totalCostUsd.toFixed(3)}).`,
  );

  return {
    status: 'completed',
    estimatedCostUsd: Math.round(totalCostUsd * 1000) / 1000,
    artifacts,
    output: {
      mode,
      branchRole,
      modelId,
      resolution,
      pass2Strategy,
      clips: generatedClips,
      usesFlowUiRender: false,
    },
  };
}

/**
 * Node #8: flow_bridge_handoff (Google Flow Operation Node)
 * - Supports `enginePreference: 'google_flow_extension' | 'official_api_fallback'`
 *   (delegates to `executeApiVideoGenerator` when `'official_api_fallback'`).
 * - ALWAYS runs mandatory `validateShotParameters` (preserving C3 Zero-Redescription & rapid 360° spin block).
 * - Preserves `role: branchRole` (`ugc_hooks` / `ugc_locked_body`) so C3 Cartesian Matrix produces `variantCount >= 4`.
 * - Respects `pauseInDryRun: false` in `dry_run` (e.g. C3 fast dry-run), while ALWAYS pausing in `hybrid_flow_bridge`
 *   and pausing C2 (`pauseInDryRun: true`) in `dry_run` for Chrome Side-Panel / Bridge QA capture.
 * - Uses Windows case-safe `toArtifactUrlIfWithin` (fixing `d:\` vs `D:\` bug).
 */
export async function executeFlowBridgeHandoff(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const enginePreference = String(ctx.node.config.enginePreference ?? 'google_flow_extension');
  if (enginePreference === 'official_api_fallback') {
    ctx.log('Engine preference set to official_api_fallback — delegating to Official API Video Generator.');
    return executeApiVideoGenerator(ctx);
  }

  const flowMode = String(ctx.node.config.flowMode ?? ctx.node.config.mode ?? 'flow_ingredients');
  const flowQualityTier = String(ctx.node.config.flowQualityTier ?? 'veo_3_1_lite_720p');
  const branchRole = String(ctx.node.config.branchRole ?? 'flow_bridge_take');
  const modelId = (ctx.node.config.modelId as VideoModelId) ?? 'google-flow-ui-manual';
  const resolution =
    (ctx.node.config.resolution as Resolution) ??
    (flowQualityTier === 'omni_1_2_360p_proxy'
      ? '360p'
      : flowQualityTier === 'flow_upscale_4k'
        ? '4k'
        : flowQualityTier === 'flow_upscale_1080p'
          ? '1080p'
          : '720p');

  const upstreamList = Object.values(ctx.upstreamOutputs);
  const splitOut = upstreamList.find((o) => Array.isArray(o.hooks)) ?? {};
  const directorOut = upstreamList.find((o) => Array.isArray(o.shots)) ?? {};
  const kfOut = upstreamList.find((o) => 'packagingLocked' in o) ?? {};

  // Build shot jobs for mandatory Pre-Flight validation (C3 Zero-Redescription, rapid 360° spin, Veo/Flow mutual exclusion)
  const jobs: Array<{
    id: string;
    label: string;
    prompt: string;
    aspectRatio: AspectRatio;
    durationSec: number;
    camera: CameraMovement;
    productPlateLocked: boolean;
    operationMode: ShotOperationMode;
    refCount: number;
    hasLastFrame: boolean;
    audioMode: AudioMode;
  }> = [];

  if (branchRole === 'ugc_hooks') {
    const hooks = (splitOut.hooks as Array<{ id: string; hookText: string; durationSec?: number }>) ?? [
      { id: 'hook_1', hookText: 'Hook 1 — Cận cảnh mở nắp sản phẩm', durationSec: 2 },
      { id: 'hook_2', hookText: 'Hook 2 — Rót đá viên ánh sáng studio', durationSec: 2 },
    ];
    for (const h of hooks.slice(0, 5)) {
      jobs.push({
        id: h.id,
        label: `C3 ${h.id.toUpperCase()}`,
        prompt: `${h.hookText}. Ambient SFX only, no spoken dialogue or lip movement.`,
        aspectRatio: '9:16',
        durationSec: Math.min(3, h.durationSec ?? 2),
        camera: 'dolly_in',
        productPlateLocked: false,
        operationMode: 'text_to_video',
        refCount: 0,
        hasLastFrame: false,
        audioMode: 'voiceover_first',
      });
    }
  } else if (branchRole === 'ugc_locked_body') {
    const customCamera = (ctx.node.config.cameraMovement as CameraMovement) ?? 'dolly_in';
    const customPrompt =
      typeof ctx.node.config.bodyPromptOverride === 'string'
        ? ctx.node.config.bodyPromptOverride
        : 'Exact locked product from product_plate reference image, preserve original packaging unmodified, slow dolly_in across chilled studio tabletop, ambient SFX only, no spoken dialogue.';
    jobs.push({
      id: 'locked_body_1',
      label: 'C3 LOCKED PRODUCT BODY',
      prompt: customPrompt,
      aspectRatio: '9:16',
      durationSec: 2.5,
      camera: customCamera,
      productPlateLocked: Boolean(kfOut.packagingLocked ?? true),
      operationMode: 'ingredients_to_video',
      refCount: 1,
      hasLastFrame: false,
      audioMode: 'voiceover_first',
    });
  } else if (Array.isArray(directorOut.shots) && directorOut.shots.length > 0) {
    for (const s of directorOut.shots as Array<Record<string, unknown>>) {
      const dna = (s.promptDna ?? {}) as Record<string, unknown>;
      jobs.push({
        id: String(s.shotCode ?? `shot_${jobs.length + 1}`),
        label: String(s.shotCode ?? `SHOT ${jobs.length + 1}`),
        prompt: String(dna.compiledPrompt ?? 'Cinematic Google Flow shot, ambient SFX only, no spoken dialogue.'),
        aspectRatio: (s.aspectRatio as AspectRatio) ?? '16:9',
        durationSec: Math.min(3, Number(s.durationSec ?? 2.5)),
        camera: (s.cameraMovement as CameraMovement) ?? 'dolly_in',
        productPlateLocked: Boolean(s.productPlateLocked ?? false),
        operationMode: (s.operationMode as ShotOperationMode) ?? 'ingredients_to_video',
        refCount: Number(s.referenceAssetCount ?? 0),
        hasLastFrame: Boolean(s.hasLastFrame ?? false),
        audioMode: (s.audioMode as AudioMode) ?? 'voiceover_first',
      });
    }
  }

  // Mandatory Pre-Flight Hard Validator on EVERY job (never bypass C3/Veo/Flow rules!)
  for (const job of jobs) {
    const validation = validateShotParameters({
      caseId: ctx.caseId,
      modelId,
      operationMode: job.operationMode,
      aspectRatio: job.aspectRatio,
      resolution,
      durationSec: job.durationSec,
      audioMode: job.audioMode,
      cameraMovement: job.camera,
      referenceAssetCount: job.refCount,
      hasLastFrame: job.hasLastFrame,
      extendStepCount: Number(ctx.node.config.extendStepCount ?? 0),
      sourceAspectRatio: ctx.node.config.sourceAspectRatio as AspectRatio | undefined,
      productPlateLocked: job.productPlateLocked,
      promptText: job.prompt,
    });
    if (!validation.valid) {
      const errMsg = validation.issues
        .filter((x) => x.severity === 'error')
        .map((x) => `[${x.code}] ${x.message}`)
        .join('; ');
      return {
        status: 'failed',
        errorMessage: `flow_bridge_handoff blocked "${job.id}": ${errMsg}`,
      };
    }
  }

  const episodeId = ctx.run.episodeId ?? ctx.workflow.episodeId;

  // Ensure shots exist for this episode in DB so /bridge & Chrome Side Panel display concrete shots
  if (episodeId) {
    ensureEpisodeShotsExist(ctx, episodeId);
  }

  // Pause logic:
  // - In `hybrid_flow_bridge`, ALWAYS pause for real Chrome Side-Panel / Google Flow capture.
  // - In `dry_run`, respect `pauseInDryRun` (default true, false on C3 nodes so dry_run completes matrix!).
  const pauseInDryRun = ctx.node.config.pauseInDryRun !== false;
  const shouldPause =
    !ctx.humanResumePayload &&
    (ctx.executionMode === 'hybrid_flow_bridge' ||
      (ctx.executionMode === 'dry_run' && pauseInDryRun) ||
      ctx.executionMode === 'live_api');

  if (shouldPause) {
    ctx.log(
      `Paused at Google Flow Operation Node (${flowMode} · ${flowQualityTier}): open Chrome MV3 Side-Panel on flow.google, download FlowProductionPack.zip at /bridge, or generate local FFmpeg sample clips.`,
    );
    return {
      status: 'paused_human',
      pauseReason:
        'Đang chờ đạo diễn tạo & nạp clip từ Google Flow (Chrome MV3 Side-Panel Auto-Catch / FlowProductionPack.zip) hoặc tạo clip mẫu FFmpeg local tại /bridge.',
      output: {
        episodeId,
        flowMode,
        flowQualityTier,
        enginePreference,
        branchRole,
        waitingForBridgeIngest: true,
        warnVnWatermark: Boolean(ctx.node.config.warnVnWatermark ?? true),
      },
    };
  }

  const { artifactsDir } = resolveDataPaths(ctx.dataDir);
  const clips: Array<{
    id: string;
    label: string;
    role: string;
    path: string;
    url: string;
    lastFramePath: string | null;
    lastFrameUrl: string | null;
    durationSec: number;
  }> = [];
  const artifacts: ExecutionArtifact[] = [];

  // Fast dry_run synthesis when `pauseInDryRun === false` (e.g., C3 Cartesian UGC Hook Matrix)
  if (!ctx.humanResumePayload && jobs.length > 0) {
    const outDir = path.join(artifactsDir, 'runs', sanitizeSlug(ctx.run.id), sanitizeSlug(ctx.node.id));
    const colors = ['0x0f172a', '0x164e63', '0x312e81', '0x3f1d38', '0x14532d'];

    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i]!;
      const outMp4 = path.join(outDir, `${sanitizeSlug(job.id)}.mp4`);
      const outLastPng = path.join(outDir, `${sanitizeSlug(job.id)}_last_frame.png`);
      await generateSampleTake({
        outPath: outMp4,
        label: job.label,
        subLabel: `Google Flow (${flowMode}) | ${resolution} | dry_run`,
        aspectRatio: job.aspectRatio,
        resolutionTier: '360p',
        durationSec: job.durationSec,
        backgroundColor: colors[i % colors.length],
        toneHz: 330 + i * 55,
        extractLastFramePath: outLastPng,
      });
      const url = toArtifactUrlIfWithin(artifactsDir, outMp4) ?? '';
      const lfUrl = toArtifactUrlIfWithin(artifactsDir, outLastPng);
      clips.push({
        id: job.id,
        label: job.label,
        role: branchRole,
        path: outMp4,
        url,
        lastFramePath: outLastPng,
        lastFrameUrl: lfUrl,
        durationSec: job.durationSec,
      });
      if (url) artifacts.push({ kind: 'video', label: `${job.label} (${flowMode})`, path: outMp4, url });
      if (lfUrl) artifacts.push({ kind: 'image', label: `${job.label} Last Frame`, path: outLastPng, url: lfUrl });
    }

    const creditsUsed = clips.length * PRICING_2026.flowCreditsConsumption.veoLite720pPerClip;
    ctx.log(
      `Google Flow Operation Node (${flowMode}, dry_run auto-sample) synthesized ${clips.length} real FFmpeg clip(s) with role="${branchRole}" (est. ${creditsUsed} Flow Credits).`,
    );

    return {
      status: 'completed',
      flowCreditsUsed: creditsUsed,
      artifacts,
      output: {
        flowMode,
        flowQualityTier,
        enginePreference,
        branchRole,
        clips,
        usesFlowUiRender: true,
      },
    };
  }

  // Resumed after director approval — gather takes from DB (or synthesize local FFmpeg take if none uploaded yet)
  const takes = episodeId
    ? (ctx.db
        .prepare(
          `SELECT rt.*, s.shot_code, s.aspect_ratio
           FROM render_takes rt
           JOIN shots s ON s.id = rt.shot_id
           WHERE s.episode_id = ?
           ORDER BY s.shot_index ASC, rt.take_number DESC`,
        )
        .all(episodeId) as Array<Record<string, unknown>>)
    : [];

  if (takes.length > 0) {
    const seenShots = new Set<string>();
    for (const t of takes) {
      const sid = String(t.shot_id);
      if (seenShots.has(sid)) continue;
      seenShots.add(sid);
      const fp = String(t.file_path);
      const lf = t.last_frame_path ? String(t.last_frame_path) : null;
      // Windows case-safe containment helper (fixes d:\ vs D:\ drive-letter mismatch!)
      const url = toArtifactUrlIfWithin(artifactsDir, fp) ?? '';
      const lfUrl = toArtifactUrlIfWithin(artifactsDir, lf);
      clips.push({
        id: String(t.shot_code ?? sid),
        label: String(t.shot_code ?? sid),
        role: branchRole,
        path: fp,
        url,
        lastFramePath: lf,
        lastFrameUrl: lfUrl,
        durationSec: Number(t.duration_sec ?? 2.5),
      });
      if (url) artifacts.push({ kind: 'video', label: `${t.shot_code} Take`, path: fp, url });
      if (lf && lfUrl) artifacts.push({ kind: 'image', label: `${t.shot_code} Last Frame`, path: lf, url: lfUrl });
    }
  } else {
    const outDir = path.join(artifactsDir, 'runs', sanitizeSlug(ctx.run.id), 'flow_bridge');
    const mp4 = path.join(outDir, 'bridge_take_01.mp4');
    const png = path.join(outDir, 'bridge_take_01_last_frame.png');
    await generateSampleTake({
      outPath: mp4,
      label: `${ctx.caseId} FLOW BRIDGE TAKE`,
      subLabel: `Google Flow (${flowMode}) Local FFmpeg Sample`,
      aspectRatio: ctx.caseId === 'C1' || ctx.caseId === 'C4' || ctx.caseId === 'C6' ? '16:9' : '9:16',
      resolutionTier: '360p',
      durationSec: 2.5,
      extractLastFramePath: png,
    });
    const url = toArtifactUrlIfWithin(artifactsDir, mp4) ?? '';
    const lfUrl = toArtifactUrlIfWithin(artifactsDir, png);
    clips.push({
      id: 'bridge_take_01',
      label: 'Flow Bridge Take 01',
      role: branchRole,
      path: mp4,
      url,
      lastFramePath: png,
      lastFrameUrl: lfUrl,
      durationSec: 2.5,
    });
    if (url) artifacts.push({ kind: 'video', label: 'Flow Bridge Take 01', path: mp4, url });
    if (lfUrl) artifacts.push({ kind: 'image', label: 'Flow Bridge Last Frame', path: png, url: lfUrl });
  }

  const reviewer = ctx.humanResumePayload?.reviewer ?? 'Director';
  ctx.log(
    `Google Flow Operation Node (${flowMode}) resumed by ${reviewer} with ${clips.length} take(s) ready for downstream QA/Post-Prod.`,
  );

  return {
    status: 'completed',
    flowCreditsUsed: clips.length * PRICING_2026.flowCreditsConsumption.veoLite720pPerClip,
    artifacts,
    output: {
      flowMode,
      flowQualityTier,
      enginePreference,
      branchRole,
      resumedBy: reviewer,
      clips,
      usesFlowUiRender: true,
    },
  };
}

function ensureEpisodeShotsExist(ctx: NodeExecutionContext, episodeId: string): void {
  const existing = (
    ctx.db.prepare('SELECT COUNT(*) AS c FROM shots WHERE episode_id = ?').get(episodeId) as { c: number }
  ).c;
  if (existing > 0) return;

  const directorOut = Object.values(ctx.upstreamOutputs).find((o) => Array.isArray(o.shots));
  const shots = (directorOut?.shots as Array<Record<string, unknown>>) ?? [];
  const now = new Date().toISOString();
  const sceneId = `scene_${crypto.randomUUID().slice(0, 10)}`;

  ctx.db
    .prepare(
      `INSERT INTO scenes (id, episode_id, scene_number, time_of_day, mood, summary, narration_text, duration_sec)
       VALUES (?, ?, 1, 'night', 'cinematic', 'Auto-generated scene from DAG', '', 12)`,
    )
    .run(sceneId, episodeId);

  const insertShot = ctx.db.prepare(
    `INSERT INTO shots (
      id, scene_id, episode_id, shot_code, shot_index, operation_mode, model_id,
      aspect_ratio, resolution, duration_sec, audio_mode, camera_movement,
      reference_asset_ids_json, extend_step_count, center_safe_framing,
      product_plate_locked, prompt_dna_json, status, estimated_cost_usd, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 0, 1, 0, ?, 'awaiting_flow_bridge', 0.5, ?)`,
  );

  const list =
    shots.length > 0
      ? shots
      : [
          {
            shotCode: `${ctx.caseId}-SH01`,
            operationMode: 'ingredients_to_video',
            modelId: 'google-flow-ui-manual',
            aspectRatio: '9:16',
            resolution: '720p',
            durationSec: 4,
            audioMode: 'voiceover_first',
            cameraMovement: 'dolly_in',
            promptDna: {
              subject: 'Lead character',
              action: 'Opening beat',
              environment: 'Locked location',
              camera: 'dolly_in',
              lighting: 'cinematic neon',
              styleToken: '35mm anamorphic',
              audioDirective: 'ambient SFX only, no spoken dialogue',
              negativePrompt: 'watermark',
              compiledPrompt: '35mm anamorphic dolly_in opening beat, ambient SFX only, no spoken dialogue.',
              compiledAt: now,
            },
          },
        ];

  list.forEach((s, idx) => {
    insertShot.run(
      `shot_${crypto.randomUUID().slice(0, 10)}`,
      sceneId,
      episodeId,
      String(s.shotCode ?? `SH0${idx + 1}`),
      idx,
      String(s.operationMode ?? 'ingredients_to_video'),
      String(s.modelId ?? 'google-flow-ui-manual'),
      String(s.aspectRatio ?? '9:16'),
      String(s.resolution ?? '720p'),
      Number(s.durationSec ?? 4),
      String(s.audioMode ?? 'voiceover_first'),
      String(s.cameraMovement ?? 'dolly_in'),
      JSON.stringify(s.promptDna ?? {}),
      now,
    );
  });
}

function resolvePerSecCost(modelId: VideoModelId, resolution: Resolution): number {
  if (modelId === 'gemini-omni-1.2-flash') {
    return PRICING_2026.geminiDeveloperApi.omniFlashPerSecUsd[resolution] ?? 0.07;
  }
  if (modelId === 'veo-3.1-lite-generate-001') {
    return resolution === '1080p' ? 0.08 : 0.05;
  }
  if (modelId === 'veo-3.1-fast-generate-001') {
    return resolution === '1080p' ? 0.12 : 0.1;
  }
  if (modelId === 'veo-3.1-generate-001') {
    return resolution === '4k' ? 0.6 : 0.4;
  }
  return 0.05;
}
