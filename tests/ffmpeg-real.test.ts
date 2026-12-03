import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  analyzeAudioEnergyDrops,
  assembleCartesianUgcMatrix,
  calculateBeatBarGrid,
  centerSafeCropTo916,
  checkFfmpegHealth,
  concatVideosNormalized,
  extractLocalSceneCuts,
  generateDemoContactSheetGrid,
  generateMultiSceneDemoVideo,
  generateSampleTake,
  probeMedia,
  sliceContactSheetGrid,
  swapAudioTrack,
  writePs1FallbackScript,
  writeVietnameseSrt,
} from '../server/services/ffmpeg-service';
import {
  isAcceptedWatchMediaFile,
  isIgnoredTempDownload,
  scanWatchFolder,
  waitForFileStability,
} from '../server/services/flow-pack-service';

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

function mkTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowforge-ffmpeg-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('Real Local FFmpeg 9.0.2 Multi-Mode Media Service & Watch-Folder Security', () => {
  it('detects installed FFmpeg 9.x and generates sample MP4 + last_frame.png', async () => {
    const health = await checkFfmpegHealth();
    expect(health.available).toBe(true);
    expect(health.version).toBeTruthy();

    const dir = mkTempDir();
    const mp4 = path.join(dir, 'sample.mp4');
    const lastPng = path.join(dir, 'sample_last_frame.png');

    const res = await generateSampleTake({
      outPath: mp4,
      label: 'E02-S01-SH01',
      subLabel: 'Test Sample',
      aspectRatio: '16:9',
      resolutionTier: '360p',
      durationSec: 2,
      extractLastFramePath: lastPng,
    });

    expect(fs.existsSync(mp4)).toBe(true);
    expect(fs.existsSync(lastPng)).toBe(true);
    expect(res.metrics.width).toBe(640);
    expect(res.metrics.height).toBe(360);
    expect(res.metrics.hasAudio).toBe(true);

    const pngMeta = await probeMedia(lastPng);
    expect(pngMeta.width).toBe(640);
    expect(pngMeta.height).toBe(360);
  });

  it('builds 2x2 Contact Sheet PNG and slices 4 real PNG tiles via ffmpeg -vf crop', async () => {
    const dir = mkTempDir();
    const gridPng = path.join(dir, 'sheet_2x2.png');

    const grid = await generateDemoContactSheetGrid({
      outPngPath: gridPng,
      gridLayout: '2x2',
      subjectLabel: 'Linh Neon 2099',
    });
    expect(fs.existsSync(grid.gridPath)).toBe(true);
    expect(grid.tileCount).toBe(4);

    const tiles = await sliceContactSheetGrid({
      sourceImagePath: grid.gridPath,
      outputDir: path.join(dir, 'tiles'),
      prefix: 'linh',
      gridLayout: '2x2',
    });
    expect(tiles).toHaveLength(4);
    for (const tile of tiles) {
      expect(fs.existsSync(tile.filePath)).toBe(true);
      const m = await probeMedia(tile.filePath);
      expect(m.width).toBe(400);
      expect(m.height).toBe(400);
    }
  });

  it('extracts real local MP4 scene-cut timestamps using FFmpeg 9.0.2 -fps_mode vfr', async () => {
    const dir = mkTempDir();
    const multiSceneMp4 = path.join(dir, 'multi_scene.mp4');
    await generateMultiSceneDemoVideo(multiSceneMp4);

    const dna = await extractLocalSceneCuts(multiSceneMp4, 0.35);
    expect(dna.durationSec).toBeGreaterThanOrEqual(4.5);
    expect(dna.sceneCutTimestampsSec.length).toBeGreaterThanOrEqual(2);
    expect(dna.shotBlueprints.length).toBeGreaterThanOrEqual(3);
    expect(dna.averageShotLengthSec).toBeGreaterThan(0);
  });

  it('stitches clips including silent video-only inputs, builds C3 Cartesian Matrix, C5 9:16 crop + audio swap, SRT & Beat Grid', async () => {
    const dir = mkTempDir();

    // Create a silent (no-audio) video-only MP4 to verify Critic bug #2 fix!
    const silentMp4 = path.join(dir, 'silent_flow_clip.mp4');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x1e293b:s=640x360:r=24:d=1.5',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-an',
      silentMp4,
    ]);
    expect((await probeMedia(silentMp4)).hasAudio).toBe(false);

    const audioClip = path.join(dir, 'with_audio.mp4');
    await generateSampleTake({
      outPath: audioClip,
      label: 'CLIP 2',
      aspectRatio: '16:9',
      resolutionTier: '360p',
      durationSec: 1.5,
    });

    // Linear stitch of mixed silent + audio clip must succeed cleanly!
    const master169 = path.join(dir, 'Master_16_9.mp4');
    const stitched = await concatVideosNormalized({
      inputPaths: [silentMp4, audioClip],
      outMp4Path: master169,
      aspectRatio: '16:9',
      resolutionTier: '360p',
    });
    expect(stitched.metrics.durationSec).toBeGreaterThanOrEqual(2.8);
    expect(stitched.metrics.hasAudio).toBe(true);

    // C5 Center-Safe 16:9 -> 9:16 Crop + Localized Audio Track Swap
    const short916 = path.join(dir, 'Short_9_16.mp4');
    const cropped = await centerSafeCropTo916({
      inputPath: master169,
      outPath: short916,
      startSec: 0,
      durationSec: 2,
      targetWidth: 360,
      targetHeight: 640,
    });
    expect(cropped.metrics.width).toBe(360);
    expect(cropped.metrics.height).toBe(640);

    const dubbedMp4 = path.join(dir, 'Master_EN_Dub.mp4');
    const swapped = await swapAudioTrack({
      videoPath: master169,
      outPath: dubbedMp4,
      syntheticToneHz: 523,
    });
    expect(swapped.metrics.hasAudio).toBe(true);

    // C3 Cartesian UGC Matrix (2 hooks x 1 locked body x 2 CTAs = 4 variants)
    const matrixVariants = await assembleCartesianUgcMatrix({
      hookClips: [
        { id: 'h1', path: audioClip },
        { id: 'h2', path: silentMp4 },
      ],
      lockedBodyClipPath: audioClip,
      ctaClips: [
        { id: 'cta1', path: '' },
        { id: 'cta2', path: '' },
      ],
      outputDir: path.join(dir, 'ugc_matrix'),
      aspectRatio: '9:16',
      resolutionTier: '360p',
    });
    expect(matrixVariants).toHaveLength(4);
    expect(matrixVariants.every((v) => fs.existsSync(v.outputPath))).toBe(true);

    // Vietnamese UTF-8 SRT + PS1 Fallback + Beat-Bar Grid + ebur128
    const srtPath = writeVietnameseSrt(
      [{ startSec: 0, endSec: 2.5, text: 'Sài Gòn 2099 — Tín hiệu giữa mưa đêm Kênh Tẻ.' }],
      path.join(dir, 'sub_vi.srt'),
    );
    expect(fs.readFileSync(srtPath, 'utf-8')).toContain('Sài Gòn 2099');

    const ps1Path = writePs1FallbackScript(
      [{ description: 'Sample stitch', binary: 'ffmpeg', args: ['-version'] }],
      path.join(dir, 'fallback.ps1'),
    );
    expect(fs.readFileSync(ps1Path, 'utf-8')).toContain('& ffmpeg');

    const beatGrid = calculateBeatBarGrid({ bpm: 120, beatsPerBar: 4, durationSec: 8 });
    expect(beatGrid.secondsPerBar).toBe(2);
    expect(beatGrid.bars).toHaveLength(4);

    const energy = await analyzeAudioEnergyDrops(audioClip);
    expect(energy.integratedLufs).not.toBeNull();
  });

  it('filters temporary browser downloads (.crdownload/.part/.tmp) and verifies stability debounce', async () => {
    expect(isIgnoredTempDownload('clip_01.mp4.crdownload')).toBe(true);
    expect(isIgnoredTempDownload('clip_01.mp4.part')).toBe(true);
    expect(isIgnoredTempDownload('clip_01.tmp')).toBe(true);
    expect(isIgnoredTempDownload('~$temp.mp4')).toBe(true);
    expect(isAcceptedWatchMediaFile('clip_01.mp4.crdownload')).toBe(false);
    expect(isAcceptedWatchMediaFile('clip_01.mp4')).toBe(true);

    const dir = mkTempDir();
    const inboxDir = path.join(dir, 'flow-inbox');
    fs.mkdirSync(inboxDir, { recursive: true });
    fs.writeFileSync(path.join(inboxDir, 'downloading.mp4.crdownload'), 'partial');
    fs.writeFileSync(path.join(inboxDir, 'ready_take.mp4'), 'completed-video-bytes');

    const scan = scanWatchFolder(dir);
    expect(scan.readyFiles.map((f) => f.filename)).toEqual(['ready_take.mp4']);
    expect(scan.ignoredFiles.map((f) => f.filename)).toEqual(['downloading.mp4.crdownload']);

    const stab = await waitForFileStability(path.join(inboxDir, 'ready_take.mp4'), 30, 2);
    expect(stab.stable).toBe(true);
    expect(stab.sizeBytes).toBeGreaterThan(0);
  });
});
