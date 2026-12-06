import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import yauzl from 'yauzl';
import { afterAll, describe, expect, it } from 'vitest';
import {
  CASE_BLUEPRINTS,
  findPromptJargonLeaks,
  type BridgeQueueItem,
  type ContinuityAuditRubric,
  type NextEpisodeContextResponse,
  type WorkflowGraph,
} from '@shared/index';
import { openDatabase, withTransaction } from '../server/db/client';
import { WorkflowRunner } from '../server/engine/runner';
import { RunSseHub, type BridgeSseEvent } from '../server/engine/sse-hub';
import { createApp } from '../server/index';
import {
  generateSampleTake,
  probeMedia,
  writeVietnameseAss,
} from '../server/services/ffmpeg-service';
import { wrapRawPcmToWav } from '../server/services/gemini-adapter';
import {
  buildPublishKitZip,
  detectEpisodeFlowUiWatermarkRisk,
} from '../server/services/publish-service';

const execFileAsync = promisify(execFile);

const EXT_ID_TEST = 'cccccccccccccccccccccccccccccccc';
const EXT_ORIGIN_TEST = `chrome-extension://${EXT_ID_TEST}`;

const tempDirs: string[] = [];

function createIsolatedApp(autoSeed = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowforge-breakthrough-test-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'flowforge.sqlite');
  const db = openDatabase(dbPath);
  const sseHub = new RunSseHub();
  const app = createApp({ db, dataDir: dir, sseHub, autoSeed });
  return { dir, dbPath, db, sseHub, app };
}

/**
 * Generates raw 16-bit signed mono PCM audio (e.g. matching Gemini 3.8 TTS 24kHz PCM output).
 */
function synthesizeRawPcm16Mono(
  durationSec: number,
  freqHz: number,
  sampleRate = 24000,
  amplitude = 0.25,
): Buffer {
  const totalSamples = Math.round(durationSec * sampleRate);
  const buf = Buffer.alloc(totalSamples * 2);
  for (let i = 0; i < totalSamples; i++) {
    const sample = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amplitude;
    const clamped = Math.max(-1, Math.min(1, sample));
    buf.writeInt16LE(Math.round(clamped * 32767), i * 2);
  }
  return buf;
}

/**
 * Reads all entry names from a real ZIP archive on disk via yauzl.
 */
async function listZipEntries(zipPath: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const entries: string[] = [];
    yauzl.open(zipPath, { lazyEntries: true }, (openErr, zipfile) => {
      if (openErr || !zipfile) {
        reject(openErr ?? new Error('Unable to open ZIP archive'));
        return;
      }
      zipfile.readEntry();
      zipfile.on('entry', (entry) => {
        entries.push(entry.fileName);
        zipfile.readEntry();
      });
      zipfile.on('end', () => resolve(entries));
      zipfile.on('error', reject);
    });
  });
}

afterAll(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore transient Windows file handle cleanup timing
    }
  }
});

describe('Tier-1 Breakthrough Suite: Real FFmpeg 9.0.2 NLE Finishing, Gemini TTS/Vision QA, Multi-Take/Mutex, Ep N+1 Continuity & Security', () => {
  // ============================================================================
  // (a) Real FFmpeg NLE Finishing & PublishKit
  // ============================================================================
  it('(a) trims 2 synthetic MP4 clips, extracts clean last_frame.png, mixes WAV VO+BGM with 720p libass Vietnamese burn-in, and bundles PublishKit.zip', async () => {
    const { dir, db, app } = createIsolatedApp(true);
    try {
      // 1. Create a fresh 9:16 channel -> series -> episode -> 2 shots with Vietnamese narration
      const chRes = await app.request('/api/channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'NLE Finishing Test Channel',
          niche: 'Drama Short',
          defaultLanguage: 'vi-VN',
        }),
      });
      expect(chRes.status).toBe(201);
      const channelId = ((await chRes.json()) as { channel: { id: string } }).channel.id;

      const srRes = await app.request('/api/series', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId,
          title: 'Series NLE Test 9:16',
          defaultCaseId: 'C1',
          aspectRatio: '9:16',
          targetDurationSec: 30,
        }),
      });
      expect(srRes.status).toBe(201);
      const seriesId = ((await srRes.json()) as { series: { id: string } }).series.id;

      const epRes = await app.request('/api/episodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seriesId,
          title: 'Tập 1: Cú Chạm Mở Màn',
          hookText: 'Cú chạm mở màn — Đừng bỏ lỡ!',
          scriptText: 'Cú chạm mở màn — Đừng bỏ lỡ! Ánh đèn Sài Gòn bừng sáng.',
          thumbnailTitle: 'CÚ CHẠM MỞ MÀN',
        }),
      });
      expect(epRes.status).toBe(201);
      const episodeId = ((await epRes.json()) as { episode: { id: string } }).episode.id;

      const shot1Res = await app.request(`/api/episodes/${episodeId}/shots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shotCode: 'E01-SH01',
          aspectRatio: '9:16',
          durationSec: 2.5,
          narrationVi: 'Cú chạm mở màn — Đừng bỏ lỡ!',
          subtitleText: 'Cú chạm mở màn — Đừng bỏ lỡ!',
          subject: 'Young director stepping onto a neon rooftop',
          action: 'Raises glowing camera rig toward the horizon',
          compiledPrompt:
            'Vertical 9:16 cinematic shot, slow push in on young director raising a camera rig on a neon rooftop.',
        }),
      });
      expect(shot1Res.status).toBe(201);
      const shot1Id = ((await shot1Res.json()) as { shot: { id: string } }).shot.id;

      const shot2Res = await app.request(`/api/episodes/${episodeId}/shots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shotCode: 'E01-SH02',
          aspectRatio: '9:16',
          durationSec: 2.5,
          narrationVi: 'Đêm mưa Kênh Tẻ chưa bao giờ yên bình.',
          subtitleText: 'Đêm mưa Kênh Tẻ chưa bao giờ yên bình.',
          subject: 'Rain droplets glowing on glass window',
          action: 'Slow push in toward blurred city traffic',
          compiledPrompt:
            'Vertical 9:16 cinematic close-up, slow push in on rain droplets glowing across a dark glass window.',
        }),
      });
      expect(shot2Res.status).toBe(201);
      const shot2Id = ((await shot2Res.json()) as { shot: { id: string } }).shot.id;

      // 2. Create 2 real synthetic 720p 9:16 MP4 clips & ingest them via Bridge multipart endpoint
      const scratchDir = path.join(dir, 'scratch_nle');
      fs.mkdirSync(scratchDir, { recursive: true });
      const clip1Src = path.join(scratchDir, 'clip_01.mp4');
      const clip2Src = path.join(scratchDir, 'clip_02.mp4');

      await generateSampleTake({
        outPath: clip1Src,
        label: 'SHOT 01',
        subLabel: '720p Vertical Take',
        aspectRatio: '9:16',
        resolutionTier: '720p',
        durationSec: 2.4,
        backgroundColor: '0x1e293b',
        toneHz: 330,
      });
      await generateSampleTake({
        outPath: clip2Src,
        label: 'SHOT 02',
        subLabel: '720p Vertical Take',
        aspectRatio: '9:16',
        resolutionTier: '720p',
        durationSec: 2.4,
        backgroundColor: '0x312e81',
        toneHz: 440,
      });

      const ingestClip = async (shotId: string, filePath: string, name: string) => {
        const form = new FormData();
        form.append(
          'file',
          new File([new Uint8Array(fs.readFileSync(filePath))], name, { type: 'video/mp4' }),
        );
        const res = await app.request(`/api/bridge/shots/${shotId}/ingest-file`, {
          method: 'POST',
          body: form,
        });
        expect(res.status).toBe(201);
        return (await res.json()) as {
          take: { id: string; resolution: string; lastFramePath: string | null };
        };
      };

      const take1Ingested = await ingestClip(shot1Id, clip1Src, 'shot1_720p.mp4');
      const take2Ingested = await ingestClip(shot2Id, clip2Src, 'shot2_720p.mp4');
      expect(take1Ingested.take.resolution).not.toBe('360p');
      expect(take2Ingested.take.resolution).not.toBe('360p');

      // 3. Trim Take 1 explicitly (0.4s..1.8s) and Take 2 with autoWarpTrim: true
      const invalidTrimRes = await app.request(`/api/bridge/takes/${take1Ingested.take.id}/trim`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trimStartSec: 1.5, trimEndSec: 1.7 }),
      });
      expect(invalidTrimRes.status).toBe(400);
      expect(((await invalidTrimRes.json()) as { code: string }).code).toBe('TRIM_TOO_SHORT');

      const trim1Res = await app.request(`/api/bridge/takes/${take1Ingested.take.id}/trim`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trimStartSec: 0.4, trimEndSec: 1.8 }),
      });
      expect(trim1Res.status).toBe(200);
      const trim1Body = (await trim1Res.json()) as {
        take: { trimStartSec: number; trimEndSec: number | null; lastFramePath: string | null };
        lastFrameUrl: string | null;
        trimmedDurationSec: number;
      };
      expect(trim1Body.take.trimStartSec).toBe(0.4);
      expect(trim1Body.take.trimEndSec).toBe(1.8);
      expect(trim1Body.trimmedDurationSec).toBeCloseTo(1.4, 2);
      expect(trim1Body.lastFrameUrl).toMatch(/^\/api\/artifacts\/.*_clean_.*_last_frame\.png$/);
      expect(trim1Body.take.lastFramePath).toBeTruthy();
      expect(fs.existsSync(trim1Body.take.lastFramePath!)).toBe(true);
      const cleanPngMeta = await probeMedia(trim1Body.take.lastFramePath!);
      expect(cleanPngMeta.width).toBe(720);
      expect(cleanPngMeta.height).toBe(1280);

      const trim2Res = await app.request(`/api/bridge/takes/${take2Ingested.take.id}/trim`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoWarpTrim: true }),
      });
      expect(trim2Res.status).toBe(200);
      const trim2Body = (await trim2Res.json()) as {
        take: { trimStartSec: number; trimEndSec: number | null; lastFramePath: string | null };
        trimmedDurationSec: number;
      };
      expect(trim2Body.take.trimStartSec).toBe(0.4);
      expect(trim2Body.trimmedDurationSec).toBeGreaterThanOrEqual(1.2);
      expect(fs.existsSync(trim2Body.take.lastFramePath!)).toBe(true);

      // 4. Upload real WAV Voiceover + BGM via POST /api/episodes/:episodeId/audio/upload
      const voWav = wrapRawPcmToWav(synthesizeRawPcm16Mono(2.6, 440, 24000, 0.3), 24000, 1, 16);
      const bgmWav = wrapRawPcmToWav(synthesizeRawPcm16Mono(3.2, 220, 24000, 0.2), 24000, 1, 16);

      const voForm = new FormData();
      voForm.append('kind', 'voiceover');
      voForm.append('file', new File([new Uint8Array(voWav)], 'vo_vi.wav', { type: 'audio/wav' }));
      const voUpRes = await app.request(`/api/episodes/${episodeId}/audio/upload`, {
        method: 'POST',
        body: voForm,
      });
      expect(voUpRes.status).toBe(201);
      const voUpBody = (await voUpRes.json()) as {
        ok: boolean;
        kind: string;
        audioUrl: string;
        hasAudio: boolean;
        durationSec: number;
      };
      expect(voUpBody.ok).toBe(true);
      expect(voUpBody.kind).toBe('voiceover');
      expect(voUpBody.hasAudio).toBe(true);
      expect(voUpBody.durationSec).toBeGreaterThan(2.4);
      expect(voUpBody.audioUrl).toMatch(/^\/api\/artifacts\/.*\.wav$/);

      const bgmForm = new FormData();
      bgmForm.append('kind', 'bgm');
      bgmForm.append('file', new File([new Uint8Array(bgmWav)], 'bgm_bed.wav', { type: 'audio/wav' }));
      const bgmUpRes = await app.request(`/api/episodes/${episodeId}/audio/upload`, {
        method: 'POST',
        body: bgmForm,
      });
      expect(bgmUpRes.status).toBe(201);
      const bgmUpBody = (await bgmUpRes.json()) as {
        ok: boolean;
        kind: string;
        hasAudio: boolean;
        durationSec: number;
      };
      expect(bgmUpBody.ok).toBe(true);
      expect(bgmUpBody.kind).toBe('bgm');
      expect(bgmUpBody.hasAudio).toBe(true);
      expect(bgmUpBody.durationSec).toBeGreaterThan(3.0);

      // 5. Render real 720p Master + Burned Vietnamese .ass (tiktok_bold) + crossfade + duckBgm + loudnorm
      const renderRes = await app.request(`/api/episodes/${episodeId}/finishing/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resolutionTier: '720p',
          burnSubtitles: true,
          subtitlePreset: 'tiktok_bold',
          crossfadeSec: 0.3,
          duckBgm: true,
          normalizeLoudness: true,
          bgmVolumeDb: -16,
        }),
      });
      expect(renderRes.status).toBe(200);
      const renderBody = (await renderRes.json()) as {
        ok: boolean;
        masterVideoPath: string;
        burnedMasterVideoPath: string | null;
        srtPath: string | null;
        assPath: string | null;
        crossfadeApplied: boolean;
        clipCount: number;
      };
      expect(renderBody.ok).toBe(true);
      expect(renderBody.clipCount).toBe(2);
      expect(renderBody.crossfadeApplied).toBe(true);
      expect(fs.existsSync(renderBody.masterVideoPath)).toBe(true);
      expect(renderBody.burnedMasterVideoPath).toBeTruthy();
      expect(fs.existsSync(renderBody.burnedMasterVideoPath!)).toBe(true);
      expect(renderBody.srtPath && fs.existsSync(renderBody.srtPath)).toBe(true);
      expect(renderBody.assPath && fs.existsSync(renderBody.assPath)).toBe(true);

      // Verify Vietnamese UTF-8 NFC cue persisted cleanly into both .srt and .ass
      const assText = fs.readFileSync(renderBody.assPath!, 'utf-8');
      const srtText = fs.readFileSync(renderBody.srtPath!, 'utf-8');
      expect(assText.replace(/\\N/g, ' ')).toContain('Cú chạm mở màn — Đừng bỏ lỡ!');
      expect(srtText).toContain('Cú chạm mở màn — Đừng bỏ lỡ!');

      // Verify with real ffprobe: 720p (NOT 360p!), audio stream present, valid duration
      const cleanProbe = await probeMedia(renderBody.masterVideoPath);
      expect(cleanProbe.width).toBe(720);
      expect(cleanProbe.height).toBe(1280);
      expect(cleanProbe.hasAudio).toBe(true);
      expect(cleanProbe.durationSec).toBeGreaterThanOrEqual(2.2);
      expect(cleanProbe.durationSec).toBeLessThanOrEqual(3.8);

      const burnedProbe = await probeMedia(renderBody.burnedMasterVideoPath!);
      expect(burnedProbe.width).toBe(720);
      expect(burnedProbe.height).toBe(1280);
      expect(burnedProbe.hasAudio).toBe(true);
      expect(burnedProbe.durationSec).toBeGreaterThanOrEqual(2.2);

      // 6. Build PublishKit.zip and verify all 4 media/subtitle deliverables exist inside the archive
      const distRes = await app.request('/api/distribution/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          episodeId,
          channelId,
          platform: 'youtube_shorts',
          languageCode: 'vi-VN',
          regionCode: 'VN',
          title: 'Tập 1: Cú Chạm Mở Màn',
          description: 'Phim ngắn thử nghiệm NLE',
          hashtags: ['#FlowForge', '#Shorts'],
          thumbnailText: 'CÚ CHẠM MỞ MÀN',
          deliveryTier: 'tier3_publish_kit_zip',
        }),
      });
      expect(distRes.status).toBe(201);
      const jobId = ((await distRes.json()) as { job: { id: string } }).job.id;

      const kit = await buildPublishKitZip(db, jobId, dir);
      expect(fs.existsSync(kit.zipPath)).toBe(true);
      expect(kit.sizeBytes).toBeGreaterThan(1000);

      const zipEntries = await listZipEntries(kit.zipPath);
      expect(zipEntries).toContain('MasterVideo.mp4');
      expect(zipEntries).toContain('MasterVideo_subtitled.mp4');
      expect(zipEntries).toContain('subtitles.srt');
      expect(zipEntries).toContain('subtitles.ass');
      expect(zipEntries).toContain('publish_metadata.json');
    } finally {
      db.close();
    }
  }, 60_000);

  // ============================================================================
  // (b) Gemini Raw-PCM -> WAV Header Wrapper + Honest 3-Frame Dry-Run Vision QA
  // ============================================================================
  it('(b) wraps raw 24kHz mono PCM to valid ffprobe-readable WAV without double-wrapping RIFF and runs honest 3-frame Dry-Run Vision QA', async () => {
    const { dir, db, app } = createIsolatedApp(true);
    const savedGeminiKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    try {
      // 1. Unit test wrapRawPcmToWav(rawPcm24kHzMono)
      const rawPcm = synthesizeRawPcm16Mono(1.0, 520, 24000, 0.3);
      expect(rawPcm.subarray(0, 4).toString('ascii')).not.toBe('RIFF');

      const wavBuf = wrapRawPcmToWav(rawPcm, 24000, 1, 16);
      expect(wavBuf.byteLength).toBe(44 + rawPcm.byteLength);
      expect(wavBuf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(wavBuf.subarray(8, 12).toString('ascii')).toBe('WAVE');

      // Already-RIFF buffer must be returned completely untouched (no double header)
      const unchangedBuf = wrapRawPcmToWav(wavBuf, 24000, 1, 16);
      expect(unchangedBuf.byteLength).toBe(wavBuf.byteLength);
      expect(Buffer.compare(unchangedBuf, wavBuf)).toBe(0);

      // Verify wrapped WAV via real ffprobe: 24kHz, 1 channel, pcm_s16le
      const wavPath = path.join(dir, 'wrapped_24k_mono.wav');
      fs.writeFileSync(wavPath, wavBuf);
      const { stdout } = await execFileAsync(
        'ffprobe',
        [
          '-v',
          'error',
          '-select_streams',
          'a:0',
          '-show_entries',
          'stream=codec_name,sample_rate,channels',
          '-of',
          'json',
          wavPath,
        ],
        { windowsHide: true },
      );
      const ffJson = JSON.parse(stdout) as {
        streams: Array<{ codec_name: string; sample_rate: string; channels: number }>;
      };
      expect(ffJson.streams).toHaveLength(1);
      expect(ffJson.streams[0]!.codec_name).toBe('pcm_s16le');
      expect(ffJson.streams[0]!.sample_rate).toBe('24000');
      expect(ffJson.streams[0]!.channels).toBe(1);

      const probed = await probeMedia(wavPath);
      expect(probed.hasAudio).toBe(true);
      expect(probed.durationSec).toBeCloseTo(1.0, 1);

      // 2. Honest 3-Frame Dry-Run Vision QA on a real take via POST /api/bridge/takes/:takeId/audit
      const firstShot = db
        .prepare('SELECT id FROM shots ORDER BY created_at ASC LIMIT 1')
        .get() as { id: string };
      expect(firstShot?.id).toBeTruthy();

      const genRes = await app.request(`/api/bridge/shots/${firstShot.id}/generate-sample`, {
        method: 'POST',
      });
      expect(genRes.status).toBe(201);
      const takeId = ((await genRes.json()) as { take: { id: string } }).take.id;

      const auditRes = await app.request(`/api/bridge/takes/${takeId}/audit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ useLiveVision: false }),
      });
      expect(auditRes.status).toBe(200);
      const auditBody = (await auditRes.json()) as {
        takeId: string;
        rubric: ContinuityAuditRubric;
      };
      const rubric = auditBody.rubric;

      // Must stay strictly honest: visionScored = false, no fake Vision scores!
      expect(rubric.visionScored).toBe(false);
      expect(rubric.mode).toBe('dry_run_ffprobe_manual');
      expect(rubric.overallScore).toBeNull();
      expect(rubric.axes.every((a) => a.score === null)).toBe(true);

      // Must extract 3 real keyframes (head, mid, tail) persisted on disk and in DB
      expect(rubric.keyframes).toBeDefined();
      expect(rubric.keyframes!.map((k) => k.label)).toEqual(['head', 'mid', 'tail']);

      const takeRow = db
        .prepare('SELECT keyframes_json FROM render_takes WHERE id = ?')
        .get(takeId) as { keyframes_json: string };
      const storedKeyframes = JSON.parse(takeRow.keyframes_json) as Array<{
        label: string;
        path: string;
        url?: string;
      }>;
      expect(storedKeyframes).toHaveLength(3);
      expect(storedKeyframes.map((k) => k.label)).toEqual(['head', 'mid', 'tail']);
      for (const kf of storedKeyframes) {
        expect(fs.existsSync(kf.path), `Missing extracted keyframe on disk: ${kf.path}`).toBe(true);
        const imgMeta = await probeMedia(kf.path);
        expect(imgMeta.width).toBeGreaterThan(0);
        expect(imgMeta.height).toBeGreaterThan(0);
      }
    } finally {
      if (savedGeminiKey !== undefined) {
        process.env.GEMINI_API_KEY = savedGeminiKey;
      }
      db.close();
    }
  }, 45_000);

  // ============================================================================
  // (c) Multi-Take Winner Selection, Surgical Retake Loop, C3 Dual-Bridge Isolation & Run Mutex
  // ============================================================================
  it('(c) enforces Multi-Take winner selection, Surgical Retake sanitization, C3 dual-bridge isolation, nested SAVEPOINT & per-runId mutex', async () => {
    const { dir, db, sseHub, app } = createIsolatedApp(true);
    const bridgeEvents: BridgeSseEvent[] = [];
    const unsubscribe = sseHub.subscribeBridge((evt) => bridgeEvents.push(evt));

    try {
      // ---- Part 1: Multi-Take Winner Selection (Pick Take #1 over newer/rejected Take #2) ----
      const chRes = await app.request('/api/channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Multi-Take Channel', niche: 'Sci-Fi' }),
      });
      const channelId = ((await chRes.json()) as { channel: { id: string } }).channel.id;
      const srRes = await app.request('/api/series', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId,
          title: 'Multi-Take Series',
          defaultCaseId: 'C2',
          aspectRatio: '16:9',
        }),
      });
      const seriesId = ((await srRes.json()) as { series: { id: string } }).series.id;
      const epRes = await app.request('/api/episodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seriesId,
          title: 'Ep Winner Selection',
          hookText: 'Hero opening',
          scriptText: 'Hero walks through neon alley.',
        }),
      });
      const epId = ((await epRes.json()) as { episode: { id: string } }).episode.id;

      const shotRes = await app.request(`/api/episodes/${epId}/shots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shotCode: 'E01-SH01',
          aspectRatio: '16:9',
          durationSec: 2.5,
          subject: 'Cyberpunk courier in raincoat',
          action: 'Looks over glowing canal bridge',
          compiledPrompt:
            'Widescreen 16:9 shot of a courier in a wet raincoat looking across a glowing canal bridge at night.',
        }),
      });
      expect(shotRes.status).toBe(201);
      const shotId = ((await shotRes.json()) as { shot: { id: string } }).shot.id;

      // Generate Take #1 and Take #2 on the same shot
      const t1Res = await app.request(`/api/bridge/shots/${shotId}/generate-sample`, {
        method: 'POST',
      });
      const t2Res = await app.request(`/api/bridge/shots/${shotId}/generate-sample`, {
        method: 'POST',
      });
      const take1 = ((await t1Res.json()) as { take: { id: string; filePath: string; takeNumber: number } }).take;
      const take2 = ((await t2Res.json()) as { take: { id: string; filePath: string; takeNumber: number } }).take;
      expect(take1.takeNumber).toBe(1);
      expect(take2.takeNumber).toBe(2);

      // Select Take #1 as winner and reject newer Take #2
      const selRes = await app.request(`/api/bridge/takes/${take1.id}/select`, { method: 'POST' });
      expect(selRes.status).toBe(200);
      expect(((await selRes.json()) as { selectedTakeId: string }).selectedTakeId).toBe(take1.id);

      const rejRes = await app.request(`/api/bridge/takes/${take2.id}/reroll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Warp artifacts on Take #2' }),
      });
      expect(rejRes.status).toBe(200);

      // Create & start C2 workflow in hybrid_flow_bridge -> pauses at c2_flow_bridge
      const wfC2Res = await app.request('/api/workflows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId,
          episodeId: epId,
          name: 'C2 Multi-Take Winner Test',
          caseId: 'C2',
          graph: CASE_BLUEPRINTS.C2.defaultGraph,
        }),
      });
      expect(wfC2Res.status).toBe(201);
      const wfC2Id = ((await wfC2Res.json()) as { workflow: { id: string } }).workflow.id;

      const startC2 = await app.request('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: wfC2Id,
          episodeId: epId,
          executionMode: 'hybrid_flow_bridge',
          sync: true,
        }),
      });
      expect(startC2.status).toBe(201);
      const c2RunId = ((await startC2.json()) as { run: { id: string } }).run.id;

      const resumeC2 = await app.request(`/api/runs/${c2RunId}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nodeId: 'c2_flow_bridge',
          decision: 'approved',
          reviewer: 'QA Suite',
          notes: 'Stitch winner Take #1 only',
          checkedItems: [],
        }),
      });
      expect(resumeC2.status).toBe(200);

      const bridgeExec = db
        .prepare('SELECT output_json FROM node_executions WHERE run_id = ? AND node_id = ?')
        .get(c2RunId, 'c2_flow_bridge') as { output_json: string };
      const bridgeOut = JSON.parse(bridgeExec.output_json) as {
        clips: Array<{ takeId?: string; path: string }>;
      };
      expect(bridgeOut.clips.length).toBeGreaterThanOrEqual(1);
      expect(bridgeOut.clips.some((c) => c.takeId === take1.id)).toBe(true);
      expect(bridgeOut.clips.some((c) => c.takeId === take2.id)).toBe(false);
      expect(bridgeOut.clips.every((c) => c.path !== take2.filePath)).toBe(true);

      // ---- Part 2: Surgical Retake Loop (`POST /api/bridge/takes/:takeId/apply-retake`) ----
      const retakeRes = await app.request(`/api/bridge/takes/${take1.id}/apply-retake`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patchedPrompt:
            '35mm cinematic dolly_in on courier holding glass lantern, product_plate, Model: nano-banana-2.1 ($0.0336/1K), voiceover_first TTS track.',
          negativePromptAdditions: ['extra fingers', 'face morphing'],
          reason: 'Face identity drift in mid frame',
        }),
      });
      expect(retakeRes.status).toBe(200);
      const retakeBody = (await retakeRes.json()) as {
        ok: boolean;
        shotId: string;
        rejectedTakeId: string;
        compiledPrompt: string;
        negativePrompt: string;
        shotStatus: string;
        selectedTakeId: string | null;
      };
      expect(retakeBody.ok).toBe(true);
      expect(retakeBody.rejectedTakeId).toBe(take1.id);
      expect(findPromptJargonLeaks(retakeBody.compiledPrompt), retakeBody.compiledPrompt).toEqual([]);
      expect(retakeBody.negativePrompt).toContain('extra fingers');
      expect(retakeBody.negativePrompt).toContain('face morphing');
      expect(retakeBody.shotStatus).toBe('awaiting_flow_bridge');
      expect(retakeBody.selectedTakeId).toBeNull();

      const updatedShotRow = db
        .prepare('SELECT status, selected_take_id FROM shots WHERE id = ?')
        .get(shotId) as { status: string; selected_take_id: string | null };
      expect(updatedShotRow.status).toBe('awaiting_flow_bridge');
      expect(updatedShotRow.selected_take_id).toBeNull();

      const updatedTake1Row = db
        .prepare('SELECT status, reroll_reason FROM render_takes WHERE id = ?')
        .get(take1.id) as { status: string; reroll_reason: string | null };
      expect(updatedTake1Row.status).toBe('rejected');
      expect(updatedTake1Row.reroll_reason).toBe('Face identity drift in mid frame');
      expect(bridgeEvents.some((e) => e.type === 'shot_retake_armed' && e.takeId === take1.id)).toBe(
        true,
      );

      // ---- Part 3: C3 Dual-Bridge Isolation (`ugc_hooks` vs `ugc_locked_body`) ----
      const epC3Res = await app.request('/api/episodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seriesId,
          title: 'C3 Dual-Bridge Isolation Ep',
          hookText: 'Hook 3s sản phẩm',
          scriptText: 'Demo sản phẩm trung thực.',
        }),
      });
      const epC3Id = ((await epC3Res.json()) as { episode: { id: string } }).episode.id;

      const hookShotRes = await app.request(`/api/episodes/${epC3Id}/shots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shotCode: 'C3-HOOK-01',
          aspectRatio: '9:16',
          durationSec: 2.2,
          branchRole: 'ugc_hooks',
          productPlateLocked: false,
          subject: 'Creator unboxing serum bottle',
          action: 'Quick reveal toward camera',
          compiledPrompt:
            'Vertical 9:16 studio clip of a creator unboxing a glass serum bottle with a crisp reveal.',
        }),
      });
      expect(hookShotRes.status).toBe(201);
      const hookShotId = ((await hookShotRes.json()) as { shot: { id: string } }).shot.id;

      const bodyShotRes = await app.request(`/api/episodes/${epC3Id}/shots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shotCode: 'C3-BODY-01',
          aspectRatio: '9:16',
          durationSec: 2.2,
          branchRole: 'ugc_locked_body',
          productPlateLocked: true,
          subject: 'Studio glass dropper bottle on stone plinth',
          action: 'Locked macro push-in highlighting label',
          compiledPrompt:
            'Vertical 9:16 locked macro push-in on a studio glass dropper bottle resting on a matte stone plinth.',
        }),
      });
      expect(bodyShotRes.status).toBe(201);
      const bodyShotId = ((await bodyShotRes.json()) as { shot: { id: string } }).shot.id;

      const hookTake = (
        (await (
          await app.request(`/api/bridge/shots/${hookShotId}/generate-sample`, { method: 'POST' })
        ).json()) as { take: { id: string } }
      ).take;
      const bodyTake = (
        (await (
          await app.request(`/api/bridge/shots/${bodyShotId}/generate-sample`, { method: 'POST' })
        ).json()) as { take: { id: string } }
      ).take;

      const wfC3Res = await app.request('/api/workflows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId,
          episodeId: epC3Id,
          name: 'C3 Dual-Bridge Isolation WF',
          caseId: 'C3',
          graph: CASE_BLUEPRINTS.C3.defaultGraph,
        }),
      });
      const wfC3Id = ((await wfC3Res.json()) as { workflow: { id: string } }).workflow.id;

      const startC3 = await app.request('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: wfC3Id,
          episodeId: epC3Id,
          executionMode: 'hybrid_flow_bridge',
          sync: true,
        }),
      });
      const c3RunId = ((await startC3.json()) as { run: { id: string } }).run.id;

      // Both c3_gen_hooks and c3_gen_body must be paused simultaneously
      const pausedC3 = (
        db
          .prepare("SELECT node_id FROM node_executions WHERE run_id = ? AND status = 'paused_human'")
          .all(c3RunId) as Array<{ node_id: string }>
      )
        .map((r) => r.node_id)
        .sort();
      expect(pausedC3).toEqual(['c3_gen_body', 'c3_gen_hooks']);

      // Resume c3_gen_hooks -> MUST receive ONLY hookTake (never bodyTake!)
      const resHooks = await app.request(`/api/runs/${c3RunId}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nodeId: 'c3_gen_hooks',
          decision: 'approved',
          reviewer: 'QA Suite',
          checkedItems: [],
        }),
      });
      expect(resHooks.status).toBe(200);
      const hooksOut = JSON.parse(
        (
          db
            .prepare('SELECT output_json FROM node_executions WHERE run_id = ? AND node_id = ?')
            .get(c3RunId, 'c3_gen_hooks') as { output_json: string }
        ).output_json,
      ) as { clips: Array<{ takeId?: string }> };
      expect(hooksOut.clips.map((c) => c.takeId)).toEqual([hookTake.id]);

      // Resume c3_gen_body -> MUST receive ONLY bodyTake (never hookTake!)
      const resBody = await app.request(`/api/runs/${c3RunId}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nodeId: 'c3_gen_body',
          decision: 'approved',
          reviewer: 'QA Suite',
          checkedItems: [],
        }),
      });
      expect(resBody.status).toBe(200);
      const bodyOut = JSON.parse(
        (
          db
            .prepare('SELECT output_json FROM node_executions WHERE run_id = ? AND node_id = ?')
            .get(c3RunId, 'c3_gen_body') as { output_json: string }
        ).output_json,
      ) as { clips: Array<{ takeId?: string }> };
      expect(bodyOut.clips.map((c) => c.takeId)).toEqual([bodyTake.id]);

      // ---- Part 4: Nested SAVEPOINT `withTransaction` + Per-`runId` Mutex on concurrent `resumeRunNode` ----
      withTransaction(db, () => {
        withTransaction(db, () => {
          db.prepare('SELECT 1').get();
        });
        expect(() =>
          withTransaction(db, () => {
            throw new Error('inner rollback test');
          }),
        ).toThrow('inner rollback test');
      });

      const mutexGraph: WorkflowGraph = {
        nodes: [
          {
            id: 'gate_node',
            type: 'human_approval_gate',
            label: 'Mutex Gate',
            position: { x: 0, y: 0 },
            config: {},
          },
          {
            id: 'slow_downstream',
            type: 'postprod_ffmpeg_assembler',
            label: 'Slow Downstream',
            position: { x: 250, y: 0 },
            config: {},
          },
        ],
        edges: [{ id: 'e1', source: 'gate_node', target: 'slow_downstream' }],
      };
      const mutexWfRes = await app.request('/api/workflows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId,
          episodeId: null,
          name: 'Mutex Test WF',
          caseId: 'C1',
          graph: mutexGraph,
        }),
      });
      expect(mutexWfRes.status).toBe(201);
      const mutexWfId = ((await mutexWfRes.json()) as { workflow: { id: string } }).workflow.id;

      let downstreamRuns = 0;
      const mutexRunner = new WorkflowRunner(
        db,
        {
          human_approval_gate: async (ctx) => {
            if (!ctx.humanResumePayload) {
              return { status: 'paused_human', pauseReason: 'Wait for mutex test', output: {} };
            }
            return { status: 'completed', output: { resumed: true } };
          },
          postprod_ffmpeg_assembler: async () => {
            downstreamRuns += 1;
            await new Promise((r) => setTimeout(r, 120));
            return { status: 'completed', output: { runCount: downstreamRuns } };
          },
        },
        sseHub,
        dir,
      );

      const parkedRun = await mutexRunner.startAndExecuteRun({
        workflowId: mutexWfId,
        executionMode: 'dry_run',
      });
      expect(parkedRun.status).toBe('paused_human');

      const resumeReq = {
        nodeId: 'gate_node',
        decision: 'approved' as const,
        reviewer: 'Concurrent Tester',
        notes: 'Double resume race test',
        checkedItems: [],
      };
      const [r1, r2] = await Promise.allSettled([
        mutexRunner.resumeRunNode(parkedRun.id, resumeReq),
        mutexRunner.resumeRunNode(parkedRun.id, resumeReq),
      ]);

      // Per-runId mutex MUST serialize both callers: first completes cleanly, second sees
      // node already completed (rejects cleanly), and downstream executes EXACTLY ONCE!
      const fulfilledCount = [r1, r2].filter((r) => r.status === 'fulfilled').length;
      const rejectedCount = [r1, r2].filter((r) => r.status === 'rejected').length;
      expect(fulfilledCount).toBe(1);
      expect(rejectedCount).toBe(1);
      expect(downstreamRuns).toBe(1);
      expect(mutexRunner.isRunInFlight(parkedRun.id)).toBe(false);
    } finally {
      unsubscribe();
      db.close();
    }
  }, 60_000);

  // ============================================================================
  // (d) Episode N -> N+1 Continuity & Hero Frame Chaining
  // ============================================================================
  it('(d) chains Episode 1 closing Hero Frame & stateOut into Episode 2 Shot 1 and resets rollingPrevLastFrameUrl on empty shots', async () => {
    const { db, app } = createIsolatedApp(true);
    try {
      // 1. Plan & commit Episode 1 via Autopilot
      const plan1Res = await app.request('/api/ai/autopilot/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'new_series',
          topic: 'Hành trình săn tín hiệu cổ giữa cơn mưa Đà Nẵng',
          caseId: 'C2',
          aspectRatio: '9:16',
          durationSec: 30,
          shotCount: 3,
          audioMode: 'voiceover_first',
        }),
      });
      expect(plan1Res.status).toBe(200);
      const plan1 = (await plan1Res.json()) as Record<string, unknown>;

      const commit1Res = await app.request('/api/ai/autopilot/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...plan1,
          mode: 'new_series',
          launchToFlow: false,
        }),
      });
      expect(commit1Res.status).toBe(201);
      const commit1 = (await commit1Res.json()) as {
        seriesId: string;
        episodeId: string;
        shots: Array<{ id: string }>;
      };
      expect(commit1.shots).toHaveLength(3);

      // Generate sample takes for Ep 1 shots & master Ep 1 via /finishing/render
      for (const s of commit1.shots) {
        const g = await app.request(`/api/bridge/shots/${s.id}/generate-sample`, { method: 'POST' });
        expect(g.status).toBe(201);
      }
      const ep1Render = await app.request(`/api/episodes/${commit1.episodeId}/finishing/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resolutionTier: '720p',
          burnSubtitles: false,
          crossfadeSec: 0,
          duckBgm: false,
          normalizeLoudness: false,
        }),
      });
      expect(ep1Render.status).toBe(200);

      // Verify state_out_json.finalFramePath is persisted on Ep 1 and exists on disk
      const ep1Row = db
        .prepare('SELECT state_out_json FROM episodes WHERE id = ?')
        .get(commit1.episodeId) as { state_out_json: string };
      const ep1StateOut = JSON.parse(ep1Row.state_out_json) as { finalFramePath?: string | null };
      expect(ep1StateOut.finalFramePath).toBeTruthy();
      expect(fs.existsSync(ep1StateOut.finalFramePath!)).toBe(true);

      // 2. Call GET /api/series/:seriesId/next-episode-context
      const ctxRes = await app.request(`/api/series/${commit1.seriesId}/next-episode-context`);
      expect(ctxRes.status).toBe(200);
      const nextCtx = (await ctxRes.json()) as NextEpisodeContextResponse;
      expect(nextCtx.previousEpisodeId).toBe(commit1.episodeId);
      expect(nextCtx.nextEpisodeNumber).toBe(2);
      expect(nextCtx.finalFramePath).toBe(ep1StateOut.finalFramePath);
      expect(nextCtx.finalFrameUrl).toMatch(/^\/api\/artifacts\/.*\.png$/);
      expect(nextCtx.stateOut).not.toBeNull();
      expect(nextCtx.stateOut?.finalFramePath).toBe(ep1StateOut.finalFramePath);

      // 3. Plan & commit Episode 2 via /api/ai/autopilot/plan + /commit (launchToFlow: true)
      const plan2Res = await app.request('/api/ai/autopilot/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'next_episode',
          existingSeriesId: commit1.seriesId,
          topic: 'Tiếp nối tập 1: mở khoá cánh cửa bí mật dưới cầu Rồng',
          caseId: 'C2',
          aspectRatio: '9:16',
          durationSec: 30,
          shotCount: 3,
          audioMode: 'voiceover_first',
        }),
      });
      expect(plan2Res.status).toBe(200);
      const plan2 = (await plan2Res.json()) as Record<string, unknown>;

      const commit2Res = await app.request('/api/ai/autopilot/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...plan2,
          mode: 'next_episode',
          existingSeriesId: commit1.seriesId,
          launchToFlow: true,
        }),
      });
      expect(commit2Res.status).toBe(201);
      const commit2 = (await commit2Res.json()) as {
        episodeId: string;
        runId: string | null;
        shots: Array<{ id: string }>;
      };
      expect(commit2.runId).toBeTruthy();
      expect(commit2.shots).toHaveLength(3);

      // Verify Ep 2 Shot 1 persisted start_frame_path = Ep1.finalFramePath AND narration_vi!
      const ep2ShotsDb = db
        .prepare(
          'SELECT id, shot_index, start_frame_path, narration_vi FROM shots WHERE episode_id = ? ORDER BY shot_index ASC',
        )
        .all(commit2.episodeId) as Array<{
        id: string;
        shot_index: number;
        start_frame_path: string | null;
        narration_vi: string;
      }>;
      expect(ep2ShotsDb[0]!.start_frame_path).toBe(ep1StateOut.finalFramePath);
      expect(ep2ShotsDb[0]!.narration_vi.trim().length).toBeGreaterThan(0);

      // 4. Generate take ONLY for Shot 1 (leave Shot 2 EMPTY) -> verify buildBridgeQueue:
      //    - Shot 1 exposes `startFrameUrl`
      //    - Shot 2 receives Shot 1's `previousLastFrameUrl`
      //    - Shot 3 receives `previousLastFrameUrl === null` (no stale leak across empty Shot 2!)
      const genEp2Shot1 = await app.request(
        `/api/bridge/shots/${ep2ShotsDb[0]!.id}/generate-sample`,
        { method: 'POST' },
      );
      expect(genEp2Shot1.status).toBe(201);

      const queueRes = await app.request('/api/bridge/queue');
      expect(queueRes.status).toBe(200);
      const { queue } = (await queueRes.json()) as { queue: BridgeQueueItem[] };
      const ep2Item = queue.find((q) => q.episodeId === commit2.episodeId);
      expect(ep2Item).toBeDefined();
      expect(ep2Item!.shots).toHaveLength(3);

      const [qShot1, qShot2, qShot3] = ep2Item!.shots;
      expect(qShot1!.startFrameUrl).toBe(nextCtx.finalFrameUrl);
      expect(qShot1!.takes).toHaveLength(1);
      expect(qShot2!.previousLastFrameUrl).toBe(qShot1!.takes[0]!.lastFrameUrl);
      expect(qShot2!.takes).toHaveLength(0);
      expect(qShot3!.previousLastFrameUrl).toBeNull();
    } finally {
      db.close();
    }
  }, 60_000);

  // ============================================================================
  // (e) Streaming Audio/ASS Artifacts, Honest Compliance & Extension Mirror
  // ============================================================================
  it('(e) streams WAV & ASS artifacts (200 + 206), flags Flow UI watermark compliance honestly, mirrors extension take routes & verifies manifest localhost permissions', async () => {
    const { dir, db, app } = createIsolatedApp(true);
    try {
      // 1. Stream .wav and .ass artifacts with HTTP 200 & HTTP 206 Partial Content
      const streamDir = path.join(dir, 'artifacts', 'test-stream');
      fs.mkdirSync(streamDir, { recursive: true });

      const wavBytes = wrapRawPcmToWav(synthesizeRawPcm16Mono(0.5, 440, 24000, 0.2), 24000, 1, 16);
      const wavFile = path.join(streamDir, 'voiceover_vi.wav');
      fs.writeFileSync(wavFile, wavBytes);

      const assFile = writeVietnameseAss(
        [{ startSec: 0, endSec: 2, text: 'Phụ đề tiếng Việt UTF-8 chuẩn NFC!' }],
        { preset: 'tiktok_bold', width: 720, height: 1280 },
        path.join(streamDir, 'subtitles_vi.ass'),
      );
      const assBytes = fs.readFileSync(assFile);

      // WAV 200 & 206
      const wav200 = await app.request('/api/artifacts/test-stream/voiceover_vi.wav');
      expect(wav200.status).toBe(200);
      expect(wav200.headers.get('content-type')).toBe('audio/wav');
      expect(wav200.headers.get('accept-ranges')).toBe('bytes');
      expect((await wav200.arrayBuffer()).byteLength).toBe(wavBytes.byteLength);

      const wav206 = await app.request('/api/artifacts/test-stream/voiceover_vi.wav', {
        headers: { Range: 'bytes=0-43' },
      });
      expect(wav206.status).toBe(206);
      expect(wav206.headers.get('content-type')).toBe('audio/wav');
      expect(wav206.headers.get('content-range')).toBe(`bytes 0-43/${wavBytes.byteLength}`);
      const wavSlice = Buffer.from(await wav206.arrayBuffer());
      expect(wavSlice.byteLength).toBe(44);
      expect(wavSlice.subarray(0, 4).toString('ascii')).toBe('RIFF');

      // ASS 200 & 206
      const ass200 = await app.request('/api/artifacts/test-stream/subtitles_vi.ass');
      expect(ass200.status).toBe(200);
      expect(ass200.headers.get('content-type')).toContain('text/plain');
      expect(ass200.headers.get('content-type')).toContain('charset=utf-8');
      expect((await ass200.text()).replace(/\\N/g, ' ')).toContain(
        'Phụ đề tiếng Việt UTF-8 chuẩn NFC!',
      );

      const ass206 = await app.request('/api/artifacts/test-stream/subtitles_vi.ass', {
        headers: { Range: 'bytes=0-31' },
      });
      expect(ass206.status).toBe(206);
      expect(ass206.headers.get('content-type')).toContain('charset=utf-8');
      expect(ass206.headers.get('content-range')).toBe(`bytes 0-31/${assBytes.byteLength}`);
      expect((await ass206.arrayBuffer()).byteLength).toBe(32);

      // 2. Honest Flow UI Watermark Compliance (`detectEpisodeFlowUiWatermarkRisk` + Distribution)
      const shotRow = db
        .prepare('SELECT id, episode_id FROM shots ORDER BY created_at ASC LIMIT 1')
        .get() as { id: string; episode_id: string };
      const epRow = db
        .prepare(
          `SELECT e.id, s.channel_id
           FROM episodes e JOIN series s ON s.id = e.series_id
           WHERE e.id = ?`,
        )
        .get(shotRow.episode_id) as { id: string; channel_id: string };

      const genTakeRes = await app.request(`/api/bridge/shots/${shotRow.id}/generate-sample`, {
        method: 'POST',
      });
      expect(genTakeRes.status).toBe(201);
      const flowTakeId = ((await genTakeRes.json()) as { take: { id: string } }).take.id;

      expect(detectEpisodeFlowUiWatermarkRisk(db, epRow.id)).toBe(true);

      const commercialJobRes = await app.request('/api/distribution/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          episodeId: epRow.id,
          channelId: epRow.channel_id,
          platform: 'tiktok',
          languageCode: 'vi-VN',
          regionCode: 'VN',
          title: 'Quảng cáo VN có Flow UI Take',
          description: 'Kiểm tra compliance VN watermark',
          hashtags: ['#Ad'],
          thumbnailText: 'REVIEW SẢN PHẨM',
          deliveryTier: 'tier3_publish_kit_zip',
          commercialDisclosure: {
            isCommercialAd: true,
            brandContentToggle: true,
            hasAdHashtag: true,
            containsSyntheticMedia: true,
            isAigc: true,
            testimonialStyle: 'honest_product_demo',
            ymylCategory: 'none',
          },
        }),
      });
      expect(commercialJobRes.status).toBe(201);
      const commercialJobBody = (await commercialJobRes.json()) as {
        job: { id: string; status: string };
        audit: { passed: boolean; flags: { vnWatermarkSafe: boolean } };
      };
      expect(commercialJobBody.audit.flags.vnWatermarkSafe).toBe(false);
      expect(commercialJobBody.audit.passed).toBe(false);
      expect(commercialJobBody.job.status).toBe('blocked_compliance');

      const distListRes = await app.request('/api/distribution/jobs');
      expect(distListRes.status).toBe(200);
      const distList = (await distListRes.json()) as {
        jobs: Array<{ id: string; usesFlowUiRender: boolean }>;
      };
      const listedJob = distList.jobs.find((j) => j.id === commercialJobBody.job.id);
      expect(listedJob?.usesFlowUiRender).toBe(true);

      // 3. Extension Mirror Endpoints (`/api/bridge/extension/takes/:takeId/{select,trim,apply-retake}`)
      const revealRes = await app.request('/api/settings/extension-token/reveal', {
        method: 'POST',
        headers: { Origin: 'http://127.0.0.1:5173', 'Sec-Fetch-Site': 'same-origin' },
      });
      expect(revealRes.status).toBe(200);
      const { token } = (await revealRes.json()) as { token: string };

      // Missing token MUST be rejected with 401
      const unauthExt = await app.request(`/api/bridge/extension/takes/${flowTakeId}/select`, {
        method: 'POST',
        headers: { Origin: EXT_ORIGIN_TEST },
      });
      expect(unauthExt.status).toBe(401);

      const extHeaders = {
        Origin: EXT_ORIGIN_TEST,
        'X-FlowForge-Ext-Token': token,
        'Content-Type': 'application/json',
      };

      const extSelect = await app.request(`/api/bridge/extension/takes/${flowTakeId}/select`, {
        method: 'POST',
        headers: extHeaders,
      });
      expect(extSelect.status).toBe(200);
      expect(extSelect.headers.get('access-control-allow-origin')).toBe(EXT_ORIGIN_TEST);
      expect(((await extSelect.json()) as { selectedTakeId: string }).selectedTakeId).toBe(
        flowTakeId,
      );

      const extTrim = await app.request(`/api/bridge/extension/takes/${flowTakeId}/trim`, {
        method: 'PATCH',
        headers: extHeaders,
        body: JSON.stringify({ autoWarpTrim: true }),
      });
      expect(extTrim.status).toBe(200);
      expect(extTrim.headers.get('access-control-allow-origin')).toBe(EXT_ORIGIN_TEST);
      expect(((await extTrim.json()) as { lastFrameUrl: string | null }).lastFrameUrl).toMatch(
        /^\/api\/artifacts\/.*\.png$/,
      );

      const extRetake = await app.request(`/api/bridge/extension/takes/${flowTakeId}/apply-retake`, {
        method: 'POST',
        headers: extHeaders,
        body: JSON.stringify({
          patchedPrompt: 'Wide establishing shot across rain-lit Saigon avenue, slow push in.',
          negativePromptAdditions: ['warped text'],
          reason: 'Extension side-panel retake test',
        }),
      });
      expect(extRetake.status).toBe(200);
      expect(extRetake.headers.get('access-control-allow-origin')).toBe(EXT_ORIGIN_TEST);
      expect(((await extRetake.json()) as { shotStatus: string }).shotStatus).toBe(
        'awaiting_flow_bridge',
      );

      // 4. Verify `extension/manifest.json` includes BOTH localhost:3001 and 127.0.0.1:3001
      const manifestPath = path.resolve(process.cwd(), 'extension', 'manifest.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as {
        host_permissions: string[];
      };
      expect(manifest.host_permissions).toContain('http://localhost:3001/*');
      expect(manifest.host_permissions).toContain('http://127.0.0.1:3001/*');
    } finally {
      db.close();
    }
  }, 45_000);
});
