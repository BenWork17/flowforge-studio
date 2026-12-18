import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createApp } from '../server/index';
import { openDatabase, resolveDataPaths } from '../server/db/client';
import { initializeSchema } from '../server/db/schema';
import { RunSseHub } from '../server/engine/sse-hub';
import { probeMedia } from '../server/services/ffmpeg-service';

describe('Antigravity Neon XHigh Fallback Bridge ($0 Google Flow Credit Mode)', () => {
  let tmpDir: string;
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;
  let episodeId: string;
  let shotCodes: string[] = [];

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowforge-antigravity-'));
    db = openDatabase(path.join(tmpDir, 'flowforge.sqlite'));
    initializeSchema(db);
    const sseHub = new RunSseHub();
    app = createApp({ db, dataDir: tmpDir, sseHub, autoSeed: false });

    // Commit a 2-shot anime series via Autopilot API
    const commitRes = await app.request('/api/ai/autopilot/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'new_series',
        channelName: 'Kênh Hoạt Hình Test',
        seriesTitle: 'Mochi Antigravity Test',
        episodeTitle: 'Tập 1: Test Chú Chó Chuông Thần',
        episodeNumber: 1,
        caseId: 'C2',
        aspectRatio: '16:9',
        durationSec: 18,
        audioMode: 'voiceover_first',
        styleToken: 'Classic 2D Japanese anime cel animation',
        lightingLock: 'Warm golden afternoon sunbeams',
        characters: [
          {
            tempKey: 'mochi',
            name: 'Mochi',
            assetType: 'character',
            roleTag: 'LEAD',
            promptToken: 'Sky-blue robotic puppy Mochi with golden bell',
          },
        ],
        shots: [
          {
            shotCode: 'E01-SH01',
            title: 'Cảnh 1',
            vietnameseNarration: 'Chú chó Mochi giật mình tỉnh giấc giữa buổi chiều nắng đẹp.',
            subject: 'Puppy Mochi waking up',
            action: 'Hops comically in sunlit room',
            environment: 'Tatami bedroom',
            cameraMovement: 'dolly_in',
            lighting: 'Warm afternoon sunlight',
            flowMode: 'ingredients_to_video',
            durationSec: 3,
            audioMode: 'voiceover_first',
            referenceTempKeys: ['mochi'],
            compiledPrompt: 'Wide 16:9 2D Japanese anime shot of sky-blue puppy Mochi hopping awake in sunlit room.',
          },
          {
            shotCode: 'E01-SH02',
            title: 'Cảnh 2',
            vietnameseNarration: 'Chiếc chuông vàng trên cổ Mochi phát sáng ánh tím bí ẩn.',
            subject: 'Mochi golden bell glowing violet',
            action: 'Bell shimmers at sunset window',
            environment: 'Open bedroom window at sunset',
            cameraMovement: 'pan_right',
            lighting: 'Orange sunset with violet glow',
            flowMode: 'ingredients_to_video',
            durationSec: 3,
            audioMode: 'voiceover_first',
            referenceTempKeys: ['mochi'],
            compiledPrompt: 'Atmospheric 16:9 2D anime sunset shot of puppy Mochi with glowing violet bell by open window.',
          },
        ],
        launchToFlow: true,
        executionMode: 'hybrid_flow_bridge',
      }),
    });
    expect(commitRes.status).toBe(201);
    const body = (await commitRes.json()) as {
      episodeId: string;
      shots: Array<{ shotCode: string }>;
    };
    episodeId = body.episodeId;
    shotCodes = body.shots.map((s) => s.shotCode);
  });

  afterAll(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('builds a structured Gemini 4 Neon (XHigh) Master Prompt Pack and writes ANTIGRAVITY_PROMPT.md + manifest.json', async () => {
    const res = await app.request(
      `/api/bridge/episodes/${encodeURIComponent(episodeId)}/antigravity-pack?mode=hybrid_anime_motion&model=Gemini%204%20Neon%20(XHigh)`,
    );
    expect(res.status).toBe(200);
    const pack = (await res.json()) as {
      ok: boolean;
      targetModel: string;
      mode: string;
      inboxDir: string;
      promptFilePath: string;
      manifestPath: string;
      shotSpecs: Array<{ shotCode: string; targetMp4Path: string }>;
      masterPrompt: string;
    };
    expect(pack.ok).toBe(true);
    expect(pack.targetModel).toBe('Gemini 4 Neon (XHigh)');
    expect(pack.mode).toBe('hybrid_anime_motion');
    expect(pack.shotSpecs.length).toBe(2);
    expect(pack.masterPrompt).toContain('Gemini 4 Neon (XHigh)');
    expect(pack.masterPrompt).toContain('E01-SH01');
    expect(pack.masterPrompt).toContain('E01-SH02');
    expect(fs.existsSync(pack.promptFilePath)).toBe(true);
    expect(fs.existsSync(pack.manifestPath)).toBe(true);
  });

  it('animates keyframes into real 720p H.264 MP4s via local FFmpeg, ingests at $0 Flow credit / 0 watermark, and blocks path traversal', async () => {
    const { dataDir } = resolveDataPaths(tmpDir);
    const inboxDir = path.join(dataDir, 'antigravity-inbox', episodeId);
    fs.mkdirSync(inboxDir, { recursive: true });

    // Generate 2 real synthetic 16:9 JPG keyframes via local FFmpeg
    const img1 = path.join(inboxDir, 'E01-SH01_keyframe.jpg');
    const img2 = path.join(inboxDir, 'E01-SH02_keyframe.jpg');
    execFileSync(
      'ffmpeg',
      ['-y', '-f', 'lavfi', '-i', 'color=c=#38BDF8:s=1280x720:d=1', '-frames:v', '1', img1],
      { windowsHide: true, stdio: 'ignore' },
    );
    execFileSync(
      'ffmpeg',
      ['-y', '-f', 'lavfi', '-i', 'color=c=#FB923C:s=1280x720:d=1', '-frames:v', '1', img2],
      { windowsHide: true, stdio: 'ignore' },
    );

    // Path traversal attempt must return 403
    const badRes = await app.request(
      `/api/bridge/episodes/${encodeURIComponent(episodeId)}/antigravity-animate-scenes`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenes: [{ shotCode: shotCodes[0], imagePath: 'C:\\Windows\\win.ini' }],
        }),
      },
    );
    expect(badRes.status).toBe(403);

    // Real scene animation + ingest
    const animRes = await app.request(
      `/api/bridge/episodes/${encodeURIComponent(episodeId)}/antigravity-animate-scenes`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenes: [
            { shotCode: 'E01-SH01', imagePath: img1, durationSec: 2, cameraMovement: 'dolly_in', fxPreset: 'anime_sparkle' },
            { shotCode: 'E01-SH02', imagePath: img2, durationSec: 2, cameraMovement: 'pan_right', fxPreset: 'sunset_glow' },
          ],
          resolutionTier: '720p',
          fps: 24,
          addAmbientBed: true,
          approveImmediately: true,
        }),
      },
    );
    expect(animRes.status).toBe(201);
    const animJson = (await animRes.json()) as {
      ok: boolean;
      ingestedCount: number;
      engineTrack: string;
      modelId: string;
      flowCreditsUsed: number;
      estimatedCostUsd: number;
      items: Array<{ shotCode: string; width: number; height: number; approved: boolean; lastFrameUrl: string }>;
    };
    expect(animJson.ok).toBe(true);
    expect(animJson.ingestedCount).toBe(2);
    expect(animJson.engineTrack).toBe('antigravity_neon_xhigh');
    expect(animJson.modelId).toBe('antigravity-neon-xhigh');
    expect(animJson.flowCreditsUsed).toBe(0);
    expect(animJson.estimatedCostUsd).toBe(0);
    expect(animJson.items[0]?.width).toBe(1280);
    expect(animJson.items[0]?.height).toBe(720);
    expect(animJson.items[0]?.approved).toBe(true);
    expect(animJson.items[0]?.lastFrameUrl).toContain('_last_frame.png');

    // Verify inbox scan re-ingest also works cleanly from generated MP4s in inboxDir
    const scanRes = await app.request(
      `/api/bridge/episodes/${encodeURIComponent(episodeId)}/antigravity-ingest`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scanInbox: true, approveImmediately: true }),
      },
    );
    expect(scanRes.status).toBe(201);
    const scanJson = (await scanRes.json()) as { ingestedCount: number };
    expect(scanJson.ingestedCount).toBe(2);

    // Verify rendered MP4 file via real ffprobe
    const outMp4 = path.join(inboxDir, 'E01-SH01.mp4');
    expect(fs.existsSync(outMp4)).toBe(true);
    const meta = await probeMedia(outMp4);
    expect(meta.width).toBe(1280);
    expect(meta.height).toBe(720);
    expect(meta.hasAudio).toBe(true);
    expect(meta.durationSec).toBeGreaterThanOrEqual(1.8);
  }, 60_000);
});
