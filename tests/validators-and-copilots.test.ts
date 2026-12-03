import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  calculateSeriesEconomics,
  computeJaccardNgramOverlapPct,
  validateCompliance,
  validateShotParameters,
} from '@shared/index';
import { openDatabase } from '../server/db/client';
import { seedDatabase } from '../server/db/seed';
import {
  applyHookVariantToEpisode,
  diagnoseHook3Seconds,
  validateAndRepairPromptDna,
} from '../server/services/ai-copilot-service';

const tempDirs: string[] = [];

function createTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowforge-val-test-'));
  tempDirs.push(dir);
  const db = openDatabase(path.join(dir, 'val.sqlite'));
  seedDatabase(db);
  return { dir, db };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('Pre-Flight Veo/FTC/Anti-Slop Validators, 2026 Cost Router & AI Copilots', () => {
  it('blocks Veo referenceImages + lastFrame mutual exclusion, Veo Lite extend/4K, and extend > 2 / aspect mismatch', () => {
    const mutual = validateShotParameters({
      caseId: 'C6',
      modelId: 'veo-3.1-fast-generate-001',
      operationMode: 'first_last_frame',
      aspectRatio: '16:9',
      resolution: '1080p',
      durationSec: 6,
      audioMode: 'lyria_bpm_grid',
      cameraMovement: 'dolly_in',
      referenceAssetCount: 2,
      hasLastFrame: true,
      extendStepCount: 0,
      productPlateLocked: false,
      promptText: 'Cinematic match cut, muted ambience only.',
    });
    expect(mutual.valid).toBe(false);
    expect(mutual.issues.some((i) => i.code === 'VEO_MUTUAL_EXCLUSION_REF_AND_LAST_FRAME')).toBe(true);

    const liteBad = validateShotParameters({
      caseId: 'C1',
      modelId: 'veo-3.1-lite-generate-001',
      operationMode: 'extend_video',
      aspectRatio: '9:16',
      resolution: '4k',
      durationSec: 6,
      audioMode: 'voiceover_first',
      cameraMovement: 'static',
      referenceAssetCount: 0,
      hasLastFrame: false,
      extendStepCount: 3,
      productPlateLocked: false,
      promptText: 'Misty river dawn.',
    });
    expect(liteBad.valid).toBe(false);
    const codes = liteBad.issues.map((i) => i.code);
    expect(codes).toContain('VEO_LITE_NO_EXTEND');
    expect(codes).toContain('VEO_LITE_NO_4K');
    expect(codes).toContain('VEO_EXTEND_MISSING_SOURCE_ASPECT_RATIO');
    expect(codes).toContain('VEO_EXTEND_CHAIN_OVER_LIMIT');

    const aspectMismatch = validateShotParameters({
      caseId: 'C2',
      modelId: 'veo-3.1-fast-generate-001',
      operationMode: 'extend_video',
      aspectRatio: '16:9',
      sourceAspectRatio: '9:16',
      resolution: '720p',
      durationSec: 6,
      audioMode: 'voiceover_first',
      cameraMovement: 'dolly_in',
      referenceAssetCount: 0,
      hasLastFrame: false,
      extendStepCount: 1,
      productPlateLocked: false,
      promptText: 'Continue wet alley scene.',
    });
    expect(aspectMismatch.valid).toBe(false);
    expect(aspectMismatch.issues.some((i) => i.code === 'VEO_EXTEND_ASPECT_RATIO_MISMATCH')).toBe(true);
  });

  it('blocks C3 Packaging Zero-Redescription, rapid 360 spin, and warns on voiceover_first dialogue leak', () => {
    const c3Bad = validateShotParameters({
      caseId: 'C3',
      modelId: 'veo-3.1-fast-generate-001',
      operationMode: 'ingredients_to_video',
      aspectRatio: '9:16',
      resolution: '1080p',
      durationSec: 6,
      audioMode: 'voiceover_first',
      cameraMovement: 'orbit_360_rapid',
      referenceAssetCount: 1,
      hasLastFrame: false,
      extendStepCount: 0,
      productPlateLocked: true,
      promptText:
        'Rapid 360 spin around coffee can where the label says "PHIN LANH 250ML" and person says "Mua ngay di!"',
    });
    expect(c3Bad.valid).toBe(false);
    const codes = c3Bad.issues.map((i) => i.code);
    expect(codes).toContain('C3_FORBIDDEN_RAPID_360_SPIN');
    expect(codes).toContain('C3_PACKAGING_ZERO_REDESCRIPTION');
    expect(codes).toContain('VOICEOVER_FIRST_DIALOGUE_LEAK');
  });

  it('enforces FTC 16 CFR Part 465, YMYL, YT Nov 2026 private default, Anti-Slop Jaccard, and C5 Duplicate Guard', () => {
    const ftcBlocked = validateCompliance({
      caseId: 'C3',
      platform: 'tiktok',
      title: 'Trải nghiệm thật 7 ngày uống cà phê giảm 5kg',
      scriptText: 'Tôi đã dùng sản phẩm này 7 ngày và trải nghiệm thật của mình là chữa khỏi tiểu đường luôn!',
      thumbnailText: 'BÍ MẬT ĐỔI ĐỜI SAU BẢY NGÀY DÙNG THỬ',
      languageCode: 'vi-VN',
      regionCode: 'VN',
      commercialDisclosure: {
        isCommercialAd: true,
        brandContentToggle: false,
        hasAdHashtag: false,
        containsSyntheticMedia: false,
        isAigc: false,
        testimonialStyle: 'first_person_testimonial',
        ymylCategory: 'medical',
      },
      usesFlowUiRender: true,
      targetMarketVietnam: true,
      centerSafeFraming: true,
      audioMode: 'voiceover_first',
    });

    expect(ftcBlocked.passed).toBe(false);
    const codes = ftcBlocked.issues.map((i) => i.code);
    expect(codes).toContain('FTC_FAKE_FIRST_PERSON_TESTIMONIAL');
    expect(codes).toContain('DUAL_AD_AND_AI_DISCLOSURE_REQUIRED');
    expect(codes).toContain('YMYL_POLICY_BLOCK');
    expect(codes).toContain('VN_VISIBLE_WATERMARK_COMMERCIAL_BLOCK');
    expect(codes).toContain('THUMBNAIL_MOBILE_WORD_LIMIT');

    // YouTube missing/public privacyStatus ALWAYS forced to "private"
    const ytCheck = validateCompliance({
      caseId: 'C1',
      platform: 'youtube_long',
      title: 'Sử Việt 938',
      scriptText: 'Trận địa cọc ngầm trên sông Bạch Đằng tận dụng quy luật thủy triều.',
      thumbnailText: 'BẪY THỦY TRIỀU',
      languageCode: 'vi-VN',
      regionCode: 'VN',
      privacyStatus: 'public',
      commercialDisclosure: {
        isCommercialAd: false,
        brandContentToggle: false,
        hasAdHashtag: false,
        containsSyntheticMedia: true,
        isAigc: true,
        testimonialStyle: 'editorial_story',
        ymylCategory: 'none',
      },
      usesFlowUiRender: false,
      targetMarketVietnam: true,
      centerSafeFraming: true,
      audioMode: 'voiceover_first',
    });
    expect(ytCheck.enforcedPrivacyStatus).toBe('private');
    expect(ytCheck.flags.youtubePrivacyEnforced).toBe(true);

    // Non-commercial TikTok missing isAigc blocked
    const ttNoAi = validateCompliance({
      caseId: 'C2',
      platform: 'tiktok',
      title: 'Sài Gòn 2099',
      scriptText: 'Đêm mưa neon Quận 4.',
      thumbnailText: 'QUẬN 4',
      languageCode: 'vi-VN',
      regionCode: 'VN',
      commercialDisclosure: {
        isCommercialAd: false,
        brandContentToggle: false,
        hasAdHashtag: false,
        containsSyntheticMedia: true,
        isAigc: false,
        testimonialStyle: 'editorial_story',
        ymylCategory: 'none',
      },
      usesFlowUiRender: false,
      targetMarketVietnam: true,
      centerSafeFraming: true,
      audioMode: 'voiceover_first',
    });
    expect(ttNoAi.passed).toBe(false);
    expect(ttNoAi.issues.some((i) => i.code === 'SOCIAL_MISSING_AIGC_DISCLOSURE')).toBe(true);

    // Anti-Slop Jaccard 3-gram overlap & C5 Same-Platform Duplicate Guard
    const dupScript = 'Ba giây sau khi cắm con chip này cả Quận 4 tắt đèn ngay lập tức trong đêm mưa.';
    expect(computeJaccardNgramOverlapPct(dupScript, dupScript, 3)).toBe(100);

    const c5Guard = validateCompliance({
      episodeId: 'ep_1',
      caseId: 'C5',
      platform: 'youtube_shorts',
      platformAccountId: 'acc_main',
      languageCode: 'en-US',
      regionCode: 'US',
      title: 'Ep 1 EN',
      scriptText: dupScript,
      thumbnailText: 'EP 1 EN',
      commercialDisclosure: {
        isCommercialAd: false,
        brandContentToggle: false,
        hasAdHashtag: false,
        containsSyntheticMedia: true,
        isAigc: true,
        testimonialStyle: 'editorial_story',
        ymylCategory: 'none',
      },
      usesFlowUiRender: false,
      targetMarketVietnam: false,
      centerSafeFraming: false,
      audioMode: 'native_dialogue_hero',
      previousEpisodeScripts: [{ id: 'ep_prev', scriptText: dupScript }],
      existingAccountPublishKeys: ['acc_main:vi-VN:ep_1'],
    });
    expect(c5Guard.passed).toBe(false);
    const c5Codes = c5Guard.issues.map((i) => i.code);
    expect(c5Codes).toContain('ANTI_SLOP_HIGH_NGRAM_OVERLAP');
    expect(c5Codes).toContain('C5_MULTI_LANG_SAME_CHANNEL_BLOCK');
    expect(c5Codes).toContain('C5_MISSING_CENTER_SAFE_FRAMING');
    expect(c5Codes).toContain('C5_NATIVE_DIALOGUE_DUB_WARNING');
  });

  it('models C4 Omni Standalone Upscale (1.0x) vs Veo Cross-Model Re-render (1.5x), C3 Matrix, and C5 < $0.50', () => {
    const c4 = calculateSeriesEconomics({
      caseId: 'C4',
      durationSec: 60,
      episodeCount: 4,
      rerollFactor: 2.0,
      ugcHookCount: 5,
      ugcCtaCount: 2,
      pass2MasterRatio: 0.4,
      targetMarketVietnam: true,
    });
    expect(c4.c4Pass2Comparison).not.toBeNull();
    expect(c4.c4Pass2Comparison!.pathAOmniStandaloneUpscale.pass2RerollMultiplier).toBe(1.0);
    expect(c4.c4Pass2Comparison!.pathBVertexVeoKeyframeRerender.pass2RerollMultiplier).toBe(1.5);
    expect(c4.c4Pass2Comparison!.pathAOmniStandaloneUpscale.preservesOriginalMotion).toBe(true);
    expect(c4.c4Pass2Comparison!.pathBVertexVeoKeyframeRerender.preservesOriginalMotion).toBe(false);
    expect(
      c4.c4Pass2Comparison!.pathBVertexVeoKeyframeRerender.totalPerEpisode1080pUsd,
    ).toBeGreaterThan(c4.c4Pass2Comparison!.pathAOmniStandaloneUpscale.totalPerEpisode1080pUsd);

    const c3 = calculateSeriesEconomics({
      caseId: 'C3',
      durationSec: 20,
      episodeCount: 1,
      rerollFactor: 2.0,
      ugcHookCount: 5,
      ugcCtaCount: 2,
      pass2MasterRatio: 0.35,
      targetMarketVietnam: true,
    });
    expect(c3.c3MatrixSummary?.totalVariants).toBe(10);
    expect(c3.c3MatrixSummary!.matrixSavingsPct).toBeGreaterThan(70);

    const c5 = calculateSeriesEconomics({
      caseId: 'C5',
      durationSec: 60,
      episodeCount: 4,
      rerollFactor: 2.0,
      ugcHookCount: 5,
      ugcCtaCount: 2,
      pass2MasterRatio: 0.35,
      targetMarketVietnam: true,
    });
    expect(c5.paths[0]!.perEpisodeUsd).toBeLessThan(0.5);
  });

  it('produces real Safety Auto-Repair Diff hunks and Hook Doctor 4 A/B variants in honest Dry-Run', async () => {
    const { dir, db } = createTempDb();
    try {
      const repair = await validateAndRepairPromptDna(
        db,
        {
          caseId: 'C3',
          modelId: 'gemini-omni-1.2-flash',
          operationMode: 'ingredients_to_video',
          aspectRatio: '9:16',
          resolution: '720p',
          durationSec: 5,
          audioMode: 'voiceover_first',
          cameraMovement: 'orbit_360_rapid',
          referenceAssetCount: 1,
          hasLastFrame: false,
          extendStepCount: 0,
          productPlateLocked: true,
          subject: 'Cold brew coffee can',
          action: 'Rapid 360 spin with violent explosion and label says PHIN LANH',
          environment: 'studio tabletop',
          lighting: 'dramatic rim light',
          styleToken: 'commercial macro',
          autoRepairSafety: true,
        },
        dir,
      );
      expect(repair.mode).toBe('dry_run');
      expect(repair.safetyDiffs.length).toBeGreaterThanOrEqual(2);
      expect(repair.valid).toBe(true); // Repaired rapid 360 spin + label redescription!

      const slowHook = await diagnoseHook3Seconds(
        db,
        {
          episodeId: 'ep_sg2099_e2',
          openingText:
            'Xin chào các bạn hôm nay mình sẽ giới thiệu cho các bạn một câu chuyện rất dài về thành phố tương lai.',
          niche: 'scifi',
          language: 'vi-VN',
          targetAudience: 'VN',
        },
        dir,
      );
      expect(slowHook.score).toBeLessThan(55);
      expect(slowHook.variants).toHaveLength(4);

      const applied = applyHookVariantToEpisode(db, 'ep_sg2099_e2', slowHook.variants[0]!.text);
      expect(applied.hookText).toBe(slowHook.variants[0]!.text);
    } finally {
      db.close();
    }
  });
});
