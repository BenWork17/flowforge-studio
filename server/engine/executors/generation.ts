import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  PRICING_2026,
  audioModeToCleanDirection,
  compileCleanFlowPrompt,
  sanitizeFlowPrompt,
  validateShotParameters,
  type AspectRatio,
  type AudioMode,
  type CameraMovement,
  type ExecutionArtifact,
  type FlowQualityTier,
  type Resolution,
  type ShotBranchRole,
  type ShotOperationMode,
  type ShotPromptDna,
  type VideoModelId,
} from '@shared/index';
import { resolveDataPaths, withTransaction } from '../../db/client';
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
import { resolveEffectiveRunContext } from './creative';

interface BibleAssetSummary {
  id: string;
  name: string;
  assetType: string;
  roleTag: string;
  promptToken: string;
  filePath: string;
}

function collectOrderedBibleAssets(
  ctx: NodeExecutionContext,
  bibleOut: Record<string, unknown>,
  effAssets: Array<Record<string, unknown>>,
): BibleAssetSummary[] {
  const fromOut = Array.isArray(bibleOut.assets)
    ? (bibleOut.assets as Array<Record<string, unknown>>).map((a) => ({
        id: String(a.id ?? ''),
        name: String(a.name ?? ''),
        assetType: String(a.assetType ?? a.asset_type ?? 'character'),
        roleTag: String(a.roleTag ?? a.role_tag ?? ''),
        promptToken: sanitizeFlowPrompt(String(a.promptToken ?? a.prompt_token ?? '')),
        filePath: String(a.filePath ?? a.file_path ?? ''),
      }))
    : [];

  const source =
    fromOut.length > 0
      ? fromOut
      : effAssets.map((a) => ({
          id: String(a.id ?? ''),
          name: String(a.name ?? ''),
          assetType: String(a.asset_type ?? 'character'),
          roleTag: String(a.role_tag ?? ''),
          promptToken: sanitizeFlowPrompt(String(a.prompt_token ?? '')),
          filePath: String(a.file_path ?? ''),
        }));

  const typeRank = (t: string): number => {
    switch (t) {
      case 'character':
        return 0;
      case 'product_plate':
        return 1;
      case 'location':
        return 2;
      case 'prop':
        return 3;
      default:
        return 4;
    }
  };

  return source
    .filter((a) => a.id.length > 0)
    .sort((a, b) => {
      const imgDiff = (a.filePath ? 0 : 1) - (b.filePath ? 0 : 1);
      if (imgDiff !== 0) return imgDiff;
      return typeRank(a.assetType) - typeRank(b.assetType);
    });
}

function pickRefAssetsForShot(
  assets: BibleAssetSummary[],
  shotIdx: number,
  operationMode: ShotOperationMode,
  modelId: VideoModelId,
  preferProductPlate = false,
): BibleAssetSummary[] {
  if (operationMode === 'first_last_frame' || operationMode === 'text_to_video') {
    return [];
  }
  const maxRefs = modelId.startsWith('veo-')
    ? PRICING_2026.vertexAiGa.maxReferenceImages
    : PRICING_2026.geminiDeveloperApi.maxReferenceImages;

  const picked: BibleAssetSummary[] = [];
  const addUnique = (asset: BibleAssetSummary | undefined) => {
    if (!asset || picked.length >= maxRefs) return;
    if (!picked.some((p) => p.id === asset.id)) picked.push(asset);
  };

  if (preferProductPlate) {
    addUnique(assets.find((a) => a.assetType === 'product_plate'));
  }

  const chars = assets.filter((a) => a.assetType === 'character');
  const locs = assets.filter((a) => a.assetType === 'location');
  const props = assets.filter((a) => a.assetType === 'prop');

  if (chars.length > 0) {
    addUnique(chars[shotIdx % chars.length]);
    if (chars.length > 1 && shotIdx % 2 === 1) {
      addUnique(chars[(shotIdx + 1) % chars.length]);
    }
  }
  addUnique(locs[0]);
  if (picked.length < Math.min(3, maxRefs) && props[0]) {
    addUnique(props[0]);
  }
  if (picked.length === 0 && assets[0]) {
    addUnique(assets[0]);
  }

  return picked;
}

/**
 * Node #4: contact_sheet_keyframer
 * Generates real 2x2 / 3x3 Contact Sheet PNG + local FFmpeg `-vf crop` tiles!
 */
export async function executeContactSheetKeyframer(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const mode = String(ctx.node.config.mode ?? 'contact_sheet_2x2');
  const eff = resolveEffectiveRunContext(ctx);
  const gridLayout: '2x2' | '3x3' =
    mode === 'contact_sheet_3x3' || ctx.launchParams.contactSheetGrid === '3x3' ? '3x3' : '2x2';

  const { artifactsDir } = resolveDataPaths(ctx.dataDir);

  // P0-3(e): Skip synthetic contact-sheet tax when real uploaded Visual Bible portraits already exist on disk!
  const realBibleImages = eff.bibleAssets.filter((a) => {
    const fp = typeof a.file_path === 'string' ? a.file_path.trim() : '';
    if (!fp || !fs.existsSync(fp)) return false;
    if (mode === 'product_keyframe') {
      return String(a.asset_type) === 'product_plate';
    }
    return String(a.asset_type) !== 'sliced_tile';
  });

  if (realBibleImages.length > 0 && mode !== 'paired_start_end') {
    const reusedTiles = realBibleImages.slice(0, 6).map((a, idx) => {
      const fp = String(a.file_path);
      const url = toArtifactUrlIfWithin(artifactsDir, fp) ?? String(a.preview_url ?? '');
      return {
        index: idx,
        label: String(a.name ?? `Ref ${idx + 1}`),
        path: fp,
        url,
      };
    });
    const artifacts: ExecutionArtifact[] = reusedTiles
      .filter((t) => t.url.length > 0)
      .map((t) => ({
        kind: 'image' as const,
        label: `Bible Ref ${t.index + 1}: ${t.label}`,
        path: t.path,
        url: t.url,
      }));
    ctx.log(
      `Reused ${reusedTiles.length} existing real Visual Bible portrait(s) directly (skipped synthetic contact sheet generation; $0.00).`,
    );
    return {
      status: 'completed',
      estimatedCostUsd: 0,
      artifacts,
      output: {
        mode,
        gridLayout,
        imageModel: 'reused_bible_portraits',
        skippedSyntheticSheet: true,
        packagingLocked: mode === 'product_keyframe',
        forbid360Spin: mode === 'product_keyframe',
        gridPath: reusedTiles[0]!.path,
        gridUrl: reusedTiles[0]!.url,
        tiles: reusedTiles,
      },
    };
  }

  const outDir = path.join(artifactsDir, 'runs', sanitizeSlug(ctx.run.id), 'contact_sheet');
  const gridPath = path.join(outDir, `${sanitizeSlug(ctx.node.id)}_${gridLayout}.png`);

  const productAsset = eff.bibleAssets.find((a) => String(a.asset_type) === 'product_plate');
  const subjectLabel =
    mode === 'product_keyframe'
      ? String(
          ctx.launchParams.productName ??
            productAsset?.name ??
            eff.episode?.title ??
            'Locked Product Plate',
        )
      : mode === 'paired_start_end'
        ? `${ctx.caseId} Paired Start-End Frames`
        : `${ctx.caseId} ${String(eff.series?.title ?? 'Contact Sheet')} ${gridLayout}`;

  const grid = await generateDemoContactSheetGrid({
    outPngPath: gridPath,
    gridLayout,
    subjectLabel,
  });

  const tileLabels =
    mode === 'paired_start_end'
      ? ['Shot 1 Start', 'Shot 1 End', 'Shot 2 Start', 'Shot 2 End']
      : mode === 'product_keyframe'
        ? ['Product Hero Front', 'Detail Macro', 'Tabletop Context', 'Clean Packshot']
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
 * Compiles clean, jargon-free cinematic Google Flow Prompt DNA + runs Pre-Flight Hard Validator.
 */
export async function executeShotPromptDirector(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const mode = String(ctx.node.config.mode ?? 'standard_shotlist');
  const eff = resolveEffectiveRunContext(ctx);
  const upstreamList = Object.values(ctx.upstreamOutputs);
  const scriptOut = upstreamList.find((o) => Array.isArray(o.beats)) ?? {};
  const audioOut = upstreamList.find((o) => Array.isArray(o.timedBeats) || 'beatGrid' in o) ?? {};
  const bibleOut = upstreamList.find((o) => 'styleToken' in o) ?? {};

  const assets = collectOrderedBibleAssets(ctx, bibleOut, eff.bibleAssets);
  const leadChar = assets.find((a) => a.assetType === 'character');
  const primaryLoc = assets.find((a) => a.assetType === 'location');

  const epTitle = String(
    eff.episode?.title ??
      scriptOut.title ??
      ctx.launchParams.topic ??
      ctx.launchParams.projectTitle ??
      eff.series?.title ??
      'Cinematic Sequence',
  );

  const isBeatSync = mode === 'beat_locked_muted' || ctx.caseId === 'C6';
  const requestedShotCount = Math.max(
    2,
    Math.min(8, Number(ctx.launchParams.shotCount ?? ctx.node.config.shotCount ?? 5) || 5),
  );

  type BeatInput = {
    beatIndex?: number;
    shotCode?: string;
    narration?: string;
    visualHint?: string;
    durationSec?: number;
    estimatedDurationSec?: number;
  };

  let rawBeats = (audioOut.timedBeats ?? scriptOut.beats) as BeatInput[] | undefined;
  if (!Array.isArray(rawBeats) || rawBeats.length === 0) {
    if (isBeatSync) {
      const beatGrid = audioOut.beatGrid as { bars?: Array<{ barIndex: number; startSec: number; endSec: number }> } | undefined;
      const barCount = Math.max(3, Math.min(requestedShotCount, beatGrid?.bars?.length ?? 4));
      const beatRoles = [
        `High-impact opening establishing reveal of ${epTitle} locked cleanly to bar 1 downbeat`,
        `Dynamic character silhouette and kinetic camera push accelerating toward the rhythmic drop`,
        `Crisp geometric match-cut transition bridging foreground motion into dramatic climax`,
        `Peak crescendo wide frame bursting with atmospheric light and suspended motion`,
        `Resonant final hero hold fading smoothly on the closing downbeat`,
      ];
      rawBeats = Array.from({ length: barCount }, (_, idx) => ({
        beatIndex: idx + 1,
        shotCode: `${ctx.caseId}-SH${String(idx + 1).padStart(2, '0')}`,
        narration: beatRoles[idx % beatRoles.length]!,
        visualHint: beatRoles[idx % beatRoles.length]!,
        durationSec: 2.5,
      }));
    } else {
      rawBeats = [
        {
          beatIndex: 1,
          shotCode: `${ctx.caseId}-SH01`,
          narration: `Opening atmospheric establishing shot introducing ${epTitle} with strong foreground depth`,
          durationSec: 4,
        },
        {
          beatIndex: 2,
          shotCode: `${ctx.caseId}-SH02`,
          narration: `Focused character tension beat advancing the central conflict of ${epTitle}`,
          durationSec: 4,
        },
        {
          beatIndex: 3,
          shotCode: `${ctx.caseId}-SH03`,
          narration: `Dramatic turning point reveal building emotional momentum toward the cliffhanger`,
          durationSec: 4,
        },
      ];
    }
  }

  const styleToken = sanitizeFlowPrompt(
    String(bibleOut.styleToken ?? eff.bible?.style_token ?? '35mm cinematic anamorphic realism'),
  );
  const lightingLock = sanitizeFlowPrompt(
    String(bibleOut.lightingLock ?? eff.bible?.lighting_lock ?? 'atmospheric cinematic key lighting'),
  );
  const lensGrammar = sanitizeFlowPrompt(
    String(bibleOut.lensGrammar ?? eff.bible?.lens_grammar ?? ''),
  );
  const negativePrompt = String(
    bibleOut.negativePromptGlobal ??
      eff.bible?.negative_prompt_global ??
      'watermark, blurry, distorted text, morphing hands',
  );

  const operationMode: ShotOperationMode = isBeatSync
    ? 'first_last_frame'
    : 'ingredients_to_video';
  const modelId: VideoModelId =
    eff.videoModel ??
    (ctx.caseId === 'C1'
      ? 'veo-3.1-lite-generate-001'
      : ctx.caseId === 'C6'
        ? 'veo-3.1-fast-generate-001'
        : 'gemini-omni-1.2-flash');
  const audioMode: AudioMode = isBeatSync ? 'lyria_bpm_grid' : eff.audioMode;
  const aspectRatio: AspectRatio = eff.aspectRatio;

  const targetCount = Math.min(8, rawBeats.length);
  const selectedBeats = rawBeats.slice(0, targetCount);

  // Optional live Gemini shot direction enrichment when GEMINI_API_KEY is configured and mode is live/hybrid
  let liveShotDirections: Array<{
    subject?: string;
    action?: string;
    environment?: string;
    lighting?: string;
    cameraMovement?: CameraMovement;
  }> = [];

  const adapter = new DualGoogleAiAdapter(ctx.dataDir);
  if (
    ctx.executionMode !== 'dry_run' &&
    !ctx.launchParams.preserveExistingShots &&
    adapter.getCredentialStatus().hasGeminiApiKey
  ) {
    const liveRes = await adapter.generateJsonLive<{
      shots?: Array<{
        subject?: string;
        action?: string;
        environment?: string;
        lighting?: string;
        cameraMovement?: CameraMovement;
      }>;
    }>({
      systemInstruction:
        'You are a Google Flow Veo/Omni cinematographer. Return JSON {"shots":[{subject,action,environment,lighting,cameraMovement}]}. Write vivid natural English cinematography ONLY. NEVER use snake_case words like dolly_in or voiceover_first inside subject/action/environment/lighting.',
      prompt: `Direct ${selectedBeats.length} cinematic shots for "${epTitle}" (${aspectRatio}, ${styleToken}). Characters: ${assets.map((a) => `${a.name}: ${a.promptToken}`).join(' | ') || 'Lead character'}. Beats:\n${selectedBeats.map((b, i) => `${i + 1}. ${b.narration ?? ''}`).join('\n')}`,
      temperature: 0.45,
    });
    if (liveRes.ok && Array.isArray(liveRes.data?.shots)) {
      liveShotDirections = liveRes.data.shots;
      ctx.log(`Polished ${liveShotDirections.length} shot prompts via live Gemini (${liveRes.modelUsed}).`);
    }
  }

  const cameraCycle: CameraMovement[] = isBeatSync
    ? ['dolly_in', 'pan_right', 'tilt_up', 'orbit_slow', 'dolly_out', 'pan_left']
    : ['dolly_in', 'pan_right', 'orbit_slow', 'tilt_down', 'dolly_out', 'handheld_micro'];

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
    referenceAssetIds: string[];
    hasLastFrame: boolean;
    productPlateLocked: boolean;
    narrationVi: string;
    subtitleText: string;
    transitionType: 'cut' | 'fade' | 'dissolve';
    branchRole: ShotBranchRole;
    promptDna: ShotPromptDna;
  }> = [];

  const now = new Date().toISOString();

  for (let i = 0; i < selectedBeats.length; i++) {
    const beat = selectedBeats[i]!;
    const liveDir = liveShotDirections[i];
    const shotCode = beat.shotCode ?? `${ctx.caseId}-SH${String(i + 1).padStart(2, '0')}`;
    const camera: CameraMovement = liveDir?.cameraMovement ?? cameraCycle[i % cameraCycle.length]!;
    const durationSec = Math.max(
      2,
      Math.min(8, Number(beat.durationSec ?? beat.estimatedDurationSec ?? 4)),
    );

    const refAssets = pickRefAssetsForShot(assets, i, operationMode, modelId, false);
    const refAssetIds = refAssets.map((a) => a.id);
    const shotChar =
      refAssets.find((a) => a.assetType === 'character') ?? leadChar;
    const shotLoc =
      refAssets.find((a) => a.assetType === 'location') ?? primaryLoc;

    const subject = sanitizeFlowPrompt(
      liveDir?.subject ||
        (shotChar?.promptToken
          ? `${shotChar.name.split('—')[0]?.trim()}, ${shotChar.promptToken}`
          : `Expressive lead figure of ${epTitle}`),
    ).replace(/\.$/, '');

    const rawAction =
      liveDir?.action ||
      beat.visualHint ||
      beat.narration ||
      `advancing the visual climax of ${epTitle} with composed dramatic expression`;
    const action = sanitizeFlowPrompt(rawAction).replace(/\.$/, '');

    const environment = sanitizeFlowPrompt(
      liveDir?.environment ||
        shotLoc?.promptToken ||
        shotLoc?.name ||
        `atmospheric cinematic interior setting for ${epTitle}`,
    ).replace(/\.$/, '');

    const lighting = sanitizeFlowPrompt(liveDir?.lighting || lightingLock).replace(/\.$/, '');
    const audioDirective = audioModeToCleanDirection(audioMode);

    const compiledPrompt = compileCleanFlowPrompt({
      aspectRatio,
      cameraMovement: camera,
      subject,
      action,
      environment,
      lighting,
      styleToken,
      lensGrammar,
      audioMode,
      audioDirective,
      productPlateLocked: false,
      centerSafeFraming: eff.centerSafeFraming,
    });

    const promptDna: ShotPromptDna = {
      subject,
      action,
      environment,
      camera,
      lighting,
      styleToken,
      audioDirective,
      negativePrompt,
      compiledPrompt,
      compiledAt: now,
    };

    const refCount = operationMode === 'first_last_frame' ? 0 : refAssetIds.length;
    const hasLastFrame = operationMode === 'first_last_frame';
    const validation = validateShotParameters({
      caseId: ctx.caseId,
      modelId,
      operationMode,
      aspectRatio,
      resolution: '720p',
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
      resolution: eff.resolution,
      durationSec,
      audioMode,
      cameraMovement: camera,
      referenceAssetCount: refCount,
      referenceAssetIds: refAssetIds,
      hasLastFrame,
      productPlateLocked: false,
      narrationVi: String(beat.narration ?? '').trim(),
      subtitleText: String(beat.narration ?? '').trim(),
      transitionType: 'cut',
      branchRole: 'main',
      promptDna,
    });
  }

  ctx.log(
    `Compiled & validated ${compiledShots.length} clean shot(s) (${operationMode}, ${modelId}, ${aspectRatio}, ${audioMode}, refs=${compiledShots.reduce((acc, s) => acc + s.referenceAssetIds.length, 0)}) with 0 hard Veo/FTC errors.`,
  );

  return {
    status: 'completed',
    output: {
      mode,
      aspectRatio,
      shotCount: compiledShots.length,
      shots: compiledShots,
    },
  };
}

interface GeneratorShotJob {
  id: string;
  label: string;
  prompt: string;
  aspectRatio: AspectRatio;
  durationSec: number;
  camera: CameraMovement;
  productPlateLocked: boolean;
  operationMode: ShotOperationMode;
  refCount: number;
  referenceAssetIds: string[];
  hasLastFrame: boolean;
  audioMode: AudioMode;
  promptDna?: ShotPromptDna;
}

function buildGeneratorJobs(
  ctx: NodeExecutionContext,
  mode: string,
  branchRole: string,
  pass2Strategy: string,
  allowDefaultFallback: boolean,
): GeneratorShotJob[] {
  const eff = resolveEffectiveRunContext(ctx);
  const upstreamList = Object.values(ctx.upstreamOutputs);
  const splitOut = upstreamList.find((o) => Array.isArray(o.hooks)) ?? {};
  const directorOut = upstreamList.find((o) => Array.isArray(o.shots)) ?? {};
  const kfOut = upstreamList.find((o) => 'packagingLocked' in o) ?? {};
  const bibleOut = upstreamList.find((o) => 'styleToken' in o) ?? {};
  const assets = collectOrderedBibleAssets(ctx, bibleOut, eff.bibleAssets);

  const styleToken = sanitizeFlowPrompt(
    String(bibleOut.styleToken ?? eff.bible?.style_token ?? '35mm cinematic realism'),
  );
  const lightingLock = sanitizeFlowPrompt(
    String(bibleOut.lightingLock ?? eff.bible?.lighting_lock ?? 'balanced studio key lighting'),
  );
  const negativePrompt = String(
    bibleOut.negativePromptGlobal ??
      eff.bible?.negative_prompt_global ??
      'watermark, blurry, distorted text, morphing limbs',
  );
  const productAsset = assets.find((a) => a.assetType === 'product_plate');
  const productName = String(
    splitOut.productName ??
      ctx.launchParams.productName ??
      productAsset?.name ??
      eff.episode?.title ??
      'Featured Product',
  );

  const jobs: GeneratorShotJob[] = [];
  const now = new Date().toISOString();

  if (branchRole === 'ugc_hooks') {
    const hooks = (splitOut.hooks as Array<{ id: string; hookText: string; durationSec?: number }>) ?? [
      { id: 'hook_1', hookText: `Opening close-up reveal of ${productName} in crisp natural studio light`, durationSec: 2 },
      { id: 'hook_2', hookText: `Lifestyle tabletop interaction highlighting ${productName} in daily use`, durationSec: 2 },
    ];
    for (const h of hooks.slice(0, 5)) {
      const compiled = compileCleanFlowPrompt({
        aspectRatio: eff.aspectRatio,
        cameraMovement: 'dolly_in',
        subject: productName,
        action: sanitizeFlowPrompt(h.hookText),
        environment: 'clean sunlit modern lifestyle tabletop',
        lighting: lightingLock,
        styleToken,
        audioMode: 'voiceover_first',
        productPlateLocked: false,
        centerSafeFraming: eff.centerSafeFraming,
      });
      jobs.push({
        id: h.id,
        label: `C3 ${h.id.toUpperCase()}`,
        prompt: compiled,
        aspectRatio: eff.aspectRatio,
        durationSec: Math.min(4, h.durationSec ?? 2),
        camera: 'dolly_in',
        productPlateLocked: false,
        operationMode: 'text_to_video',
        refCount: 0,
        referenceAssetIds: productAsset ? [productAsset.id] : [],
        hasLastFrame: false,
        audioMode: 'voiceover_first',
        promptDna: {
          subject: productName,
          action: sanitizeFlowPrompt(h.hookText).replace(/\.$/, ''),
          environment: 'clean sunlit modern lifestyle tabletop',
          camera: 'dolly_in',
          lighting: lightingLock,
          styleToken,
          audioDirective: audioModeToCleanDirection('voiceover_first'),
          negativePrompt,
          compiledPrompt: compiled,
          compiledAt: now,
        },
      });
    }
  } else if (branchRole === 'ugc_locked_body') {
    const customCamera = (ctx.node.config.cameraMovement as CameraMovement) ?? 'dolly_in';
    const hasExplicitOverride = typeof ctx.node.config.bodyPromptOverride === 'string';
    const lockedBodyOut = splitOut.lockedProductBody as { promptDirective?: string } | undefined;
    const prompt = hasExplicitOverride
      ? String(ctx.node.config.bodyPromptOverride)
      : lockedBodyOut?.promptDirective
        ? sanitizeFlowPrompt(lockedBodyOut.promptDirective)
        : compileCleanFlowPrompt({
            aspectRatio: eff.aspectRatio,
            cameraMovement: customCamera,
            subject: productName,
            action: 'clean studio product presentation with gentle ambient lighting movement',
            environment: 'minimalist modern studio tabletop',
            lighting: lightingLock,
            styleToken,
            audioMode: 'voiceover_first',
            productPlateLocked: true,
            centerSafeFraming: eff.centerSafeFraming,
          });
    const refIds = productAsset ? [productAsset.id] : [];
    jobs.push({
      id: 'locked_body_1',
      label: 'C3 LOCKED PRODUCT BODY',
      prompt,
      aspectRatio: eff.aspectRatio,
      durationSec: 2.5,
      camera: customCamera,
      productPlateLocked: Boolean(kfOut.packagingLocked ?? true),
      operationMode: 'ingredients_to_video',
      refCount: Math.max(1, refIds.length),
      referenceAssetIds: refIds,
      hasLastFrame: false,
      audioMode: 'voiceover_first',
      promptDna: {
        subject: productName,
        action: 'honest studio product presentation preserving original packaging',
        environment: 'minimalist modern studio tabletop',
        camera: customCamera,
        lighting: lightingLock,
        styleToken,
        audioDirective: audioModeToCleanDirection('voiceover_first'),
        negativePrompt,
        compiledPrompt: prompt,
        compiledAt: now,
      },
    });
  } else if (Array.isArray(directorOut.shots) && directorOut.shots.length > 0) {
    for (const s of directorOut.shots as Array<Record<string, unknown>>) {
      const dna = (s.promptDna ?? {}) as Record<string, unknown>;
      const refIds = Array.isArray(s.referenceAssetIds)
        ? (s.referenceAssetIds as unknown[]).map((id) => String(id))
        : [];
      const compiled = sanitizeFlowPrompt(
        String(
          dna.compiledPrompt ??
            compileCleanFlowPrompt({
              aspectRatio: (s.aspectRatio as AspectRatio) ?? eff.aspectRatio,
              cameraMovement: (s.cameraMovement as CameraMovement) ?? 'dolly_in',
              subject: String(eff.episode?.title ?? 'Lead subject'),
              action: 'expressive cinematic progression',
              lighting: lightingLock,
              styleToken,
              audioMode: (s.audioMode as AudioMode) ?? eff.audioMode,
            }),
        ),
      );
      jobs.push({
        id: String(s.shotCode ?? `shot_${jobs.length + 1}`),
        label: String(s.shotCode ?? `SHOT ${jobs.length + 1}`),
        prompt: compiled,
        aspectRatio: (s.aspectRatio as AspectRatio) ?? eff.aspectRatio,
        durationSec: Math.min(8, Number(s.durationSec ?? 2.5)),
        camera: (s.cameraMovement as CameraMovement) ?? 'dolly_in',
        productPlateLocked: Boolean(s.productPlateLocked ?? false),
        operationMode: (s.operationMode as ShotOperationMode) ?? 'ingredients_to_video',
        refCount: Number(s.referenceAssetCount ?? refIds.length),
        referenceAssetIds: refIds,
        hasLastFrame: Boolean(s.hasLastFrame ?? false),
        audioMode: (s.audioMode as AudioMode) ?? eff.audioMode,
        promptDna: dna.compiledPrompt ? (dna as unknown as ShotPromptDna) : undefined,
      });
    }
  } else if (allowDefaultFallback) {
    const compiled = compileCleanFlowPrompt({
      aspectRatio: eff.aspectRatio,
      cameraMovement: 'dolly_in',
      subject: String(eff.episode?.title ?? eff.series?.title ?? `Cinematic ${ctx.caseId} scene`),
      action: `high-craft visual sequence (${pass2Strategy.replace(/_/g, ' ')})`,
      environment: String(assets.find((a) => a.assetType === 'location')?.promptToken ?? 'atmospheric cinematic set'),
      lighting: lightingLock,
      styleToken,
      audioMode: eff.audioMode,
      centerSafeFraming: eff.centerSafeFraming,
    });
    jobs.push({
      id: `${ctx.node.id}_clip_1`,
      label: `${ctx.caseId} ${mode === 'omni_standalone_upscale' ? 'MASTER 1080P' : 'CLIP 1'}`,
      prompt: compiled,
      aspectRatio: eff.aspectRatio,
      durationSec: 2.5,
      camera: 'dolly_in',
      productPlateLocked: false,
      operationMode: mode === 'omni_standalone_upscale' ? 'standalone_upscale' : 'text_to_video',
      refCount: 0,
      referenceAssetIds: [],
      hasLastFrame: false,
      audioMode: eff.audioMode,
    });
  }

  return jobs;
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
  const eff = resolveEffectiveRunContext(ctx);
  const mode = String(ctx.node.config.mode ?? 'omni_master_720p_1080p');
  const branchRole = String(ctx.node.config.branchRole ?? 'standard');
  const modelId: VideoModelId =
    eff.videoModel && eff.videoModel !== 'google-flow-ui-manual'
      ? eff.videoModel
      : ((ctx.node.config.modelId as VideoModelId) ?? 'gemini-omni-1.2-flash');
  const resolution =
    (ctx.node.config.resolution as Resolution) ?? (mode === 'omni_proxy_360p' ? '360p' : eff.resolution);

  const { artifactsDir } = resolveDataPaths(ctx.dataDir);
  const outDir = path.join(artifactsDir, 'runs', sanitizeSlug(ctx.run.id), sanitizeSlug(ctx.node.id));
  const adapter = new DualGoogleAiAdapter(ctx.dataDir);

  const gateOut = Object.values(ctx.upstreamOutputs).find((o) => 'pass2Strategy' in o) ?? {};
  const pass2Strategy = String(
    gateOut.pass2Strategy ??
      ctx.launchParams.pass2Strategy ??
      ctx.node.config.pass2Strategy ??
      'omni_standalone_upscale',
  );

  const jobs = buildGeneratorJobs(ctx, mode, branchRole, pass2Strategy, true);

  const generatedClips: Array<{
    id: string;
    label: string;
    role: string;
    prompt: string;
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
        mode === 'omni_standalone_upscale' || mode === 'veo_standard_master' ? '720p' : '360p';
      await generateSampleTake({
        outPath: outMp4,
        label: job.label,
        subLabel: `${modelId} | ${resolution} | ${ctx.executionMode}`,
        aspectRatio: job.aspectRatio,
        resolutionTier: sampleTier,
        durationSec: Math.min(3, job.durationSec),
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
      prompt: job.prompt,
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
 */
export async function executeFlowBridgeHandoff(
  ctx: NodeExecutionContext,
): Promise<NodeExecutionResult> {
  const enginePreference = String(ctx.node.config.enginePreference ?? 'google_flow_extension');
  if (enginePreference === 'official_api_fallback') {
    ctx.log('Engine preference set to official_api_fallback — delegating to Official API Video Generator.');
    return executeApiVideoGenerator(ctx);
  }

  const eff = resolveEffectiveRunContext(ctx);
  const flowMode = String(ctx.node.config.flowMode ?? ctx.node.config.mode ?? 'flow_ingredients');
  const flowQualityTier = String(
    ctx.launchParams.flowQualityTier ?? ctx.node.config.flowQualityTier ?? 'veo_3_1_lite_720p',
  ) as FlowQualityTier;
  const branchRole = String(ctx.node.config.branchRole ?? 'flow_bridge_take');
  const modelId: VideoModelId =
    eff.videoModel ?? ((ctx.node.config.modelId as VideoModelId) ?? 'google-flow-ui-manual');
  const resolution =
    (ctx.node.config.resolution as Resolution) ??
    (flowQualityTier === 'omni_1_2_360p_proxy'
      ? '360p'
      : flowQualityTier === 'flow_upscale_4k'
        ? '4k'
        : flowQualityTier === 'flow_upscale_1080p'
          ? '1080p'
          : '720p');

  const jobs = buildGeneratorJobs(ctx, flowMode, branchRole, 'omni_standalone_upscale', false);

  // Mandatory Pre-Flight Hard Validator on EVERY job (enforces Veo 3 vs Omni 6 ref cap + C3/Flow rules!)
  for (const job of jobs) {
    const validation = validateShotParameters({
      caseId: ctx.caseId,
      modelId,
      flowQualityTier,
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

  // Auto-create & attach a standalone draft episode if `episodeId` is null (or sync `eff.episodeId`
  // onto `workflow_runs.episode_id` when run was started with explicit `episodeId: null`) so `/bridge`
  // NEVER returns HTTP 400 "No shot attached to this run"!
  let episodeId = eff.episodeId;
  if (!episodeId) {
    episodeId = ensureStandaloneDraftEpisode(ctx);
  } else if (!ctx.run.episodeId) {
    ctx.db
      .prepare('UPDATE workflow_runs SET episode_id = ?, updated_at = ? WHERE id = ?')
      .run(episodeId, new Date().toISOString(), ctx.run.id);
    ctx.run.episodeId = episodeId;
  }

  // Ensure real shots exist for this episode without overwriting user/Autopilot shots!
  ensureEpisodeShotsExist(ctx, episodeId, jobs);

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
    shotId?: string;
    takeId?: string;
    label: string;
    role: string;
    prompt?: string;
    path: string;
    url: string;
    lastFramePath: string | null;
    lastFrameUrl: string | null;
    durationSec: number;
    trimStartSec?: number;
    trimEndSec?: number | null;
    narrationVi?: string;
    subtitleText?: string;
    transitionType?: string;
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
        durationSec: Math.min(3, job.durationSec),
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
        prompt: job.prompt,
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
        dryRunAutoSample: true,
        usesFlowUiRender: false,
      },
    };
  }

  // Resumed after director approval — gather winning NON-REJECTED takes from DB
  // P0-2 & P0-3: Strictly prioritize `s.selected_take_id` (when not rejected), fallback to latest
  // non-rejected take, NEVER stitch rejected takes, and filter by `branch_role` for C3 dual-bridge!
  const effectiveBranchFilter: 'ugc_hooks' | 'ugc_locked_body' | null =
    branchRole === 'ugc_hooks' || branchRole === 'ugc_locked_body' ? branchRole : null;

  const allEpisodeShots = episodeId
    ? (ctx.db
        .prepare('SELECT * FROM shots WHERE episode_id = ? ORDER BY shot_index ASC')
        .all(episodeId) as Array<Record<string, unknown>>)
    : [];

  const matchedShots = effectiveBranchFilter
    ? allEpisodeShots.filter((s) => {
        const sr = String(s.branch_role ?? 'main');
        if (sr === effectiveBranchFilter) return true;
        if (sr === 'main') {
          const isLocked = Boolean(s.product_plate_locked ?? 0);
          return effectiveBranchFilter === 'ugc_locked_body' ? isLocked : !isLocked;
        }
        return false;
      })
    : allEpisodeShots;

  let anyFlowUiTake = false;
  let totalTakeCredits = 0;

  for (const s of matchedShots) {
    const sid = String(s.id);
    const selectedTakeId = s.selected_take_id ? String(s.selected_take_id) : null;

    // 1. Prioritize `shots.selected_take_id` (ONLY if status != 'rejected')
    let winningTake = selectedTakeId
      ? (ctx.db
          .prepare("SELECT * FROM render_takes WHERE id = ? AND status != 'rejected'")
          .get(selectedTakeId) as Record<string, unknown> | undefined)
      : undefined;

    // 2. Fallback to latest non-rejected take for this shot
    if (!winningTake) {
      winningTake = ctx.db
        .prepare(
          `SELECT * FROM render_takes
           WHERE shot_id = ? AND status != 'rejected'
           ORDER BY CASE WHEN status = 'approved' THEN 0 ELSE 1 END, take_number DESC
           LIMIT 1`,
        )
        .get(sid) as Record<string, unknown> | undefined;
    }

    if (!winningTake) {
      // Never stitch rejected takes!
      continue;
    }

    const fp = String(winningTake.file_path ?? '');
    if (!fp || !fs.existsSync(fp)) continue;

    const lf = winningTake.last_frame_path ? String(winningTake.last_frame_path) : null;
    const url = toArtifactUrlIfWithin(artifactsDir, fp) ?? '';
    const lfUrl = toArtifactUrlIfWithin(artifactsDir, lf);
    const takeId = String(winningTake.id);
    const shotCode = String(s.shot_code ?? sid);
    let compiledPrompt = '';
    try {
      const dna = JSON.parse(String(s.prompt_dna_json ?? '{}')) as { compiledPrompt?: string };
      compiledPrompt = String(dna.compiledPrompt ?? '');
    } catch {
      compiledPrompt = '';
    }

    if (
      Boolean(winningTake.visible_watermark_risk) ||
      String(winningTake.engine_track ?? '') === 'flow_ui_bridge'
    ) {
      anyFlowUiTake = true;
    }
    totalTakeCredits += Number(
      winningTake.flow_credits_used ?? PRICING_2026.flowCreditsConsumption.veoLite720pPerClip,
    );

    clips.push({
      id: shotCode,
      shotId: sid,
      takeId,
      label: shotCode,
      role: branchRole,
      prompt: compiledPrompt,
      path: fp,
      url,
      lastFramePath: lf,
      lastFrameUrl: lfUrl,
      durationSec: Number(winningTake.duration_sec ?? s.duration_sec ?? 2.5),
      trimStartSec:
        typeof winningTake.trim_start_sec === 'number' && Number.isFinite(winningTake.trim_start_sec)
          ? Math.max(0, winningTake.trim_start_sec)
          : 0,
      trimEndSec:
        typeof winningTake.trim_end_sec === 'number' && Number.isFinite(winningTake.trim_end_sec)
          ? winningTake.trim_end_sec
          : null,
      narrationVi: String(s.narration_vi ?? ''),
      subtitleText: String(s.subtitle_text ?? ''),
      transitionType: String(s.transition_type ?? 'cut'),
    });
    if (url) artifacts.push({ kind: 'video', label: `${shotCode} Take`, path: fp, url });
    if (lf && lfUrl) artifacts.push({ kind: 'image', label: `${shotCode} Last Frame`, path: lf, url: lfUrl });
  }

  let usedFallbackSample = false;
  if (clips.length === 0) {
    usedFallbackSample = true;
    const outDir = path.join(artifactsDir, 'runs', sanitizeSlug(ctx.run.id), 'flow_bridge');
    const mp4 = path.join(outDir, 'bridge_take_01.mp4');
    const png = path.join(outDir, 'bridge_take_01_last_frame.png');
    await generateSampleTake({
      outPath: mp4,
      label: `${ctx.caseId} FLOW BRIDGE TAKE`,
      subLabel: `Google Flow (${flowMode}) Local FFmpeg Sample`,
      aspectRatio: eff.aspectRatio,
      resolutionTier: eff.resolution === '360p' ? '360p' : '720p',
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
    totalTakeCredits = PRICING_2026.flowCreditsConsumption.veoLite720pPerClip;
  }

  // Avoid double-counting flow credits already synced on workflow_runs during live take ingest
  const existingRunCredits = Number(ctx.run.totalFlowCredits ?? 0);
  const flowCreditsDelta = Math.max(0, totalTakeCredits - existingRunCredits);

  const reviewer = ctx.humanResumePayload?.reviewer ?? 'Director';
  ctx.log(
    `Google Flow Operation Node (${flowMode}, branch="${branchRole}") resumed by ${reviewer} with ${clips.length} non-rejected take(s) ready for downstream QA/Post-Prod.`,
  );

  return {
    status: 'completed',
    flowCreditsUsed: flowCreditsDelta,
    artifacts,
    output: {
      flowMode,
      flowQualityTier,
      enginePreference,
      branchRole,
      resumedBy: reviewer,
      clips,
      usesFlowUiRender: usedFallbackSample ? ctx.executionMode === 'hybrid_flow_bridge' : anyFlowUiTake,
    },
  };
}

/**
 * Ensures standalone runs (`episodeId === null`) get a real draft episode attached to
 * `workflow_runs.episode_id` so `/bridge` and Chrome Extension never fail with HTTP 400!
 */
function ensureStandaloneDraftEpisode(ctx: NodeExecutionContext): string {
  const now = new Date().toISOString();
  return withTransaction(ctx.db, () => {
    // Re-check in case a parallel flow_bridge_handoff node already attached an episode
    const currentRun = ctx.db
      .prepare('SELECT episode_id FROM workflow_runs WHERE id = ?')
      .get(ctx.run.id) as { episode_id: string | null } | undefined;
    if (currentRun?.episode_id) {
      ctx.run.episodeId = currentRun.episode_id;
      return currentRun.episode_id;
    }

    const eff = resolveEffectiveRunContext(ctx);
    let channelId = eff.channelId;
    let seriesId = eff.seriesId;

    if (!seriesId && channelId) {
      const existingSeries = ctx.db
        .prepare('SELECT id FROM series WHERE channel_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(channelId) as { id?: string } | undefined;
      seriesId = existingSeries?.id ?? null;
    }

    if (!channelId) {
      channelId = `ch_draft_${crypto.randomUUID().slice(0, 8)}`;
      const chName = String(
        ctx.launchParams.projectTitle ?? ctx.launchParams.topic ?? ctx.workflow.name ?? 'Studio Dự Án Mới',
      ).slice(0, 80);
      ctx.db
        .prepare(
          `INSERT INTO channels (
            id, name, slug, niche, language, default_aspect_ratio, default_case_id,
            target_platform, weekly_cadence_target, style_manifesto, created_at, updated_at
          ) VALUES (?, ?, ?, 'general', 'vi-VN', ?, ?, 'youtube_shorts', 3, '', ?, ?)`,
        )
        .run(
          channelId,
          chName,
          `${sanitizeSlug(chName, 'draft').toLowerCase()}-${channelId.slice(-4)}`,
          eff.aspectRatio,
          ctx.caseId,
          now,
          now,
        );
    }

    if (!seriesId) {
      seriesId = `series_draft_${crypto.randomUUID().slice(0, 8)}`;
      const bibleRow = ctx.db
        .prepare('SELECT id FROM visual_bibles WHERE channel_id = ? LIMIT 1')
        .get(channelId) as { id?: string } | undefined;
      let bibleId = bibleRow?.id ?? null;
      if (!bibleId) {
        bibleId = `bible_${seriesId.slice(-8)}`;
        ctx.db
          .prepare(
            `INSERT INTO visual_bibles (
              id, channel_id, name, style_token, lighting_lock, color_palette_json,
              lens_grammar, audio_theme, negative_prompt_global, created_at, updated_at
            ) VALUES (?, ?, ?, '35mm cinematic realism', 'Balanced atmospheric key lighting', '[]', '35mm cinematic', '', 'watermark, blurry', ?, ?)`,
          )
          .run(bibleId, channelId, `Visual Bible — ${ctx.workflow.name}`, now, now);
      }

      ctx.db
        .prepare(
          `INSERT INTO series (
            id, channel_id, bible_id, title, premise, audio_mode, default_case_id,
            aspect_ratio, target_duration_sec, center_safe_framing,
            next_episode_tuning_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, '', ?, ?, ?, 45, 1, NULL, ?, ?)`,
        )
        .run(
          seriesId,
          channelId,
          bibleId,
          String(ctx.launchParams.topic ?? ctx.workflow.name ?? 'Standalone Series').slice(0, 100),
          eff.audioMode,
          ctx.caseId,
          eff.aspectRatio,
          now,
          now,
        );
    }

    const prevEp = ctx.db
      .prepare('SELECT COALESCE(MAX(episode_number), 0) AS maxEp FROM episodes WHERE series_id = ?')
      .get(seriesId) as { maxEp: number };
    const epNumber = prevEp.maxEp + 1;
    const epId = `ep_draft_${crypto.randomUUID().slice(0, 8)}`;
    const epTitle = String(
      ctx.launchParams.topic ??
        ctx.launchParams.productName ??
        ctx.launchParams.projectTitle ??
        `${ctx.workflow.name} — Tập ${epNumber}`,
    ).slice(0, 120);

    ctx.db
      .prepare(
        `INSERT INTO episodes (
          id, series_id, episode_number, title, hook_text, synopsis, script_text,
          thumbnail_title, status, state_in_json, state_out_json, hook_json,
          anti_slop_report_json, human_audit_log_json, master_video_path, srt_path,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, '', '', '', 'TẬP MỚI', 'in_production', ?, NULL, NULL, NULL, '[]', NULL, NULL, ?, ?)`,
      )
      .run(
        epId,
        seriesId,
        epNumber,
        epTitle,
        JSON.stringify({
          episodeNumber: Math.max(0, epNumber - 1),
          worldStateSummary: `Khởi tạo bản nháp cho ${epTitle}`,
          characters: [],
          activePlotThreads: [],
          continuityFacts: [],
          cliffhangerHook: '',
        }),
        now,
        now,
      );

    ctx.db
      .prepare('UPDATE workflow_runs SET episode_id = ?, updated_at = ? WHERE id = ?')
      .run(epId, now, ctx.run.id);
    ctx.run.episodeId = epId;
    ctx.log(`Auto-attached standalone draft episode "${epTitle}" (${epId}) so /bridge has concrete shots.`);
    return epId;
  });
}

function ensureEpisodeShotsExist(
  ctx: NodeExecutionContext,
  episodeId: string,
  currentNodeJobs: GeneratorShotJob[],
): void {
  const eff = resolveEffectiveRunContext(ctx);
  const upstreamList = Object.values(ctx.upstreamOutputs);
  const directorOut = upstreamList.find((o) => Array.isArray(o.shots));
  const splitOut = upstreamList.find((o) => Array.isArray(o.hooks));
  const bibleOut = upstreamList.find((o) => 'styleToken' in o) ?? {};
  const assets = collectOrderedBibleAssets(ctx, bibleOut, eff.bibleAssets);

  withTransaction(ctx.db, () => {
    const existing = (
      ctx.db.prepare('SELECT COUNT(*) AS c FROM shots WHERE episode_id = ?').get(episodeId) as { c: number }
    ).c;

    const wantsRegenerate =
      ctx.launchParams.regenerateShots === true && ctx.launchParams.preserveExistingShots !== true;

    if (existing > 0) {
      if (!wantsRegenerate) {
        // PRESERVE existing user / Autopilot shots!
        return;
      }
      const takeCount = (
        ctx.db
          .prepare(
            `SELECT COUNT(*) AS c FROM render_takes rt
             JOIN shots s ON s.id = rt.shot_id
             WHERE s.episode_id = ?`,
          )
          .get(episodeId) as { c: number }
      ).c;
      if (takeCount > 0) {
        // Never overwrite shots that already have recorded takes!
        return;
      }
      ctx.db.prepare('DELETE FROM shots WHERE episode_id = ?').run(episodeId);
      ctx.db.prepare('DELETE FROM scenes WHERE episode_id = ?').run(episodeId);
    }

    const now = new Date().toISOString();
    const sceneId = `scene_${crypto.randomUUID().slice(0, 10)}`;
    const firstLocation = assets.find((a) => a.assetType === 'location');

    ctx.db
      .prepare(
        `INSERT INTO scenes (id, episode_id, scene_number, location_asset_id, time_of_day, mood, summary, narration_text, duration_sec)
         VALUES (?, ?, 1, ?, 'cinematic', 'dramatic', ?, ?, 24)`,
      )
      .run(
        sceneId,
        episodeId,
        firstLocation?.id ?? null,
        String(eff.episode?.title ?? ctx.workflow.name ?? 'Generated Scene'),
        String(eff.episode?.script_text ?? ''),
      );

    const insertShot = ctx.db.prepare(
      `INSERT INTO shots (
        id, scene_id, episode_id, shot_code, shot_index, operation_mode, model_id,
        aspect_ratio, resolution, duration_sec, audio_mode, camera_movement,
        reference_asset_ids_json, narration_vi, subtitle_text, transition_type, branch_role,
        extend_step_count, center_safe_framing,
        product_plate_locked, prompt_dna_json, status, estimated_cost_usd, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'awaiting_flow_bridge', 0.35, ?)`,
    );

    const styleToken = sanitizeFlowPrompt(
      String(bibleOut.styleToken ?? eff.bible?.style_token ?? '35mm cinematic realism'),
    );
    const lightingLock = sanitizeFlowPrompt(
      String(bibleOut.lightingLock ?? eff.bible?.lighting_lock ?? 'balanced cinematic key lighting'),
    );
    const negativePrompt = String(
      bibleOut.negativePromptGlobal ??
        eff.bible?.negative_prompt_global ??
        'watermark, blurry, distorted text, morphing limbs',
    );

    // Source 1: shots from `shot_prompt_director`
    const directorShots = (directorOut?.shots as Array<Record<string, unknown>> | undefined) ?? [];
    if (directorShots.length > 0) {
      directorShots.forEach((s, idx) => {
        const refIds = Array.isArray(s.referenceAssetIds)
          ? (s.referenceAssetIds as unknown[]).map((id) => String(id))
          : pickRefAssetsForShot(
              assets,
              idx,
              (s.operationMode as ShotOperationMode) ?? 'ingredients_to_video',
              (s.modelId as VideoModelId) ?? 'google-flow-ui-manual',
            ).map((a) => a.id);
        const narr = String(s.narrationVi ?? '').trim();
        const sub = String(s.subtitleText ?? narr).trim();

        insertShot.run(
          `shot_${crypto.randomUUID().slice(0, 10)}`,
          sceneId,
          episodeId,
          String(s.shotCode ?? `SH${String(idx + 1).padStart(2, '0')}`),
          idx,
          String(s.operationMode ?? 'ingredients_to_video'),
          String(s.modelId ?? 'google-flow-ui-manual'),
          String(s.aspectRatio ?? eff.aspectRatio),
          String(s.resolution ?? eff.resolution),
          Number(s.durationSec ?? 4),
          String(s.audioMode ?? eff.audioMode),
          String(s.cameraMovement ?? 'dolly_in'),
          JSON.stringify(refIds),
          narr,
          sub,
          String(s.transitionType ?? 'cut'),
          String(s.branchRole ?? 'main'),
          eff.centerSafeFraming ? 1 : 0,
          s.productPlateLocked ? 1 : 0,
          JSON.stringify(s.promptDna ?? {}),
          now,
        );
      });
      return;
    }

    // Source 2: Case C3 (`ugc_hooks` + `ugc_locked_body` from `splitOut`)
    if (splitOut && Array.isArray(splitOut.hooks)) {
      const productAsset = assets.find((a) => a.assetType === 'product_plate');
      const productName = String(
        splitOut.productName ?? ctx.launchParams.productName ?? productAsset?.name ?? 'Featured Product',
      );
      const hooks = (splitOut.hooks as Array<{ id: string; hookText: string; durationSec?: number }>).slice(0, 5);
      const lockedBody = splitOut.lockedProductBody as
        | { id?: string; promptDirective?: string; narration?: string; durationSec?: number }
        | undefined;

      let shotIdx = 0;
      for (const h of hooks) {
        const compiled = compileCleanFlowPrompt({
          aspectRatio: eff.aspectRatio,
          cameraMovement: 'dolly_in',
          subject: productName,
          action: sanitizeFlowPrompt(h.hookText),
          environment: 'sunlit minimalist studio tabletop',
          lighting: lightingLock,
          styleToken,
          audioMode: 'voiceover_first',
          productPlateLocked: false,
          centerSafeFraming: eff.centerSafeFraming,
        });
        const dna: ShotPromptDna = {
          subject: productName,
          action: sanitizeFlowPrompt(h.hookText).replace(/\.$/, ''),
          environment: 'sunlit minimalist studio tabletop',
          camera: 'dolly_in',
          lighting: lightingLock,
          styleToken,
          audioDirective: audioModeToCleanDirection('voiceover_first'),
          negativePrompt,
          compiledPrompt: compiled,
          compiledAt: now,
        };
        insertShot.run(
          `shot_${crypto.randomUUID().slice(0, 10)}`,
          sceneId,
          episodeId,
          `C3-${h.id.toUpperCase()}`,
          shotIdx++,
          productAsset ? 'ingredients_to_video' : 'text_to_video',
          'google-flow-ui-manual',
          eff.aspectRatio,
          eff.resolution,
          Math.min(4, Number(h.durationSec ?? 2.5)),
          'voiceover_first',
          'dolly_in',
          JSON.stringify(productAsset ? [productAsset.id] : []),
          String(h.hookText ?? '').trim(),
          String(h.hookText ?? '').trim(),
          'cut',
          'ugc_hooks',
          eff.centerSafeFraming ? 1 : 0,
          0,
          JSON.stringify(dna),
          now,
        );
      }

      const bodyCompiled = lockedBody?.promptDirective
        ? sanitizeFlowPrompt(lockedBody.promptDirective)
        : compileCleanFlowPrompt({
            aspectRatio: eff.aspectRatio,
            cameraMovement: 'dolly_in',
            subject: productName,
            action: 'honest studio product presentation keeping original packaging facing lens',
            environment: 'minimalist modern studio tabletop',
            lighting: lightingLock,
            styleToken,
            audioMode: 'voiceover_first',
            productPlateLocked: true,
            centerSafeFraming: eff.centerSafeFraming,
          });
      const bodyDna: ShotPromptDna = {
        subject: productName,
        action: 'honest studio product showcase preserving original packaging',
        environment: 'minimalist modern studio tabletop',
        camera: 'dolly_in',
        lighting: lightingLock,
        styleToken,
        audioDirective: audioModeToCleanDirection('voiceover_first'),
        negativePrompt,
        compiledPrompt: bodyCompiled,
        compiledAt: now,
      };
      const bodyNarr = String(lockedBody?.narration ?? '').trim();
      insertShot.run(
        `shot_${crypto.randomUUID().slice(0, 10)}`,
        sceneId,
        episodeId,
        'C3-LOCKED-BODY',
        shotIdx++,
        'ingredients_to_video',
        'google-flow-ui-manual',
        eff.aspectRatio,
        eff.resolution,
        Math.min(6, Number(lockedBody?.durationSec ?? 3)),
        'voiceover_first',
        'dolly_in',
        JSON.stringify(productAsset ? [productAsset.id] : []),
        bodyNarr,
        bodyNarr,
        'cut',
        'ugc_locked_body',
        eff.centerSafeFraming ? 1 : 0,
        1,
        JSON.stringify(bodyDna),
        now,
      );
      return;
    }

    // Source 3: Current node jobs (if provided) or clean synthesized fallback shot
    if (currentNodeJobs.length > 0) {
      const nodeBranchRole: ShotBranchRole =
        ctx.node.config.branchRole === 'ugc_hooks' || ctx.node.config.branchRole === 'ugc_locked_body'
          ? (ctx.node.config.branchRole as ShotBranchRole)
          : 'main';
      currentNodeJobs.forEach((job, idx) => {
        const cleanPrompt = sanitizeFlowPrompt(job.prompt);
        const dna: ShotPromptDna = job.promptDna ?? {
          subject: job.label,
          action: cleanPrompt,
          environment: 'cinematic set',
          camera: job.camera,
          lighting: lightingLock,
          styleToken,
          audioDirective: audioModeToCleanDirection(job.audioMode),
          negativePrompt,
          compiledPrompt: cleanPrompt,
          compiledAt: now,
        };
        insertShot.run(
          `shot_${crypto.randomUUID().slice(0, 10)}`,
          sceneId,
          episodeId,
          job.id,
          idx,
          job.operationMode,
          'google-flow-ui-manual',
          job.aspectRatio,
          eff.resolution,
          job.durationSec,
          job.audioMode,
          job.camera,
          JSON.stringify(job.referenceAssetIds),
          '',
          '',
          'cut',
          nodeBranchRole,
          eff.centerSafeFraming ? 1 : 0,
          job.productPlateLocked ? 1 : 0,
          JSON.stringify(dna),
          now,
        );
      });
      return;
    }

    // Clean final fallback shot (ZERO raw camera enum or boilerplate!)
    const fallbackRefs = pickRefAssetsForShot(assets, 0, 'ingredients_to_video', 'google-flow-ui-manual');
    const epTitle = String(eff.episode?.title ?? eff.series?.title ?? 'Cinematic Opening');
    const lead = fallbackRefs.find((a) => a.assetType === 'character');
    const loc = fallbackRefs.find((a) => a.assetType === 'location');
    const subject = lead?.promptToken || `Expressive lead figure of ${epTitle}`;
    const action = `entering the opening moment of ${epTitle} with composed cinematic presence`;
    const environment = loc?.promptToken || `atmospheric setting for ${epTitle}`;
    const compiledPrompt = compileCleanFlowPrompt({
      aspectRatio: eff.aspectRatio,
      cameraMovement: 'dolly_in',
      subject,
      action,
      environment,
      lighting: lightingLock,
      styleToken,
      audioMode: eff.audioMode,
      centerSafeFraming: eff.centerSafeFraming,
    });
    const fallbackDna: ShotPromptDna = {
      subject: sanitizeFlowPrompt(subject).replace(/\.$/, ''),
      action: sanitizeFlowPrompt(action).replace(/\.$/, ''),
      environment: sanitizeFlowPrompt(environment).replace(/\.$/, ''),
      camera: 'dolly_in',
      lighting: lightingLock,
      styleToken,
      audioDirective: audioModeToCleanDirection(eff.audioMode),
      negativePrompt,
      compiledPrompt,
      compiledAt: now,
    };

    insertShot.run(
      `shot_${crypto.randomUUID().slice(0, 10)}`,
      sceneId,
      episodeId,
      `${ctx.caseId}-SH01`,
      0,
      'ingredients_to_video',
      'google-flow-ui-manual',
      eff.aspectRatio,
      eff.resolution,
      4,
      eff.audioMode,
      'dolly_in',
      JSON.stringify(fallbackRefs.map((a) => a.id)),
      String(eff.episode?.hook_text ?? '').trim(),
      String(eff.episode?.hook_text ?? '').trim(),
      'cut',
      'main',
      eff.centerSafeFraming ? 1 : 0,
      0,
      JSON.stringify(fallbackDna),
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
