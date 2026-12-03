import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../server/db/client';
import { RunSseHub } from '../server/engine/sse-hub';
import { createApp } from '../server/index';

const tempDirs: string[] = [];

function createIsolatedApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowforge-api-test-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'flowforge.sqlite');
  const db = openDatabase(dbPath);
  const app = createApp({ db, dataDir: dir, sseHub: new RunSseHub(), autoSeed: true });
  return { dir, dbPath, db, app };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore Windows cleanup timing
    }
  }
});

describe('End-to-End Hono API Integration Tests (10 Anti-Fake-Demo Criteria)', () => {
  it('verifies /api/health diagnostics and strictly masked /api/settings secrets persistence', async () => {
    const { db, app } = createIsolatedApp();
    try {
      const healthRes = await app.request('/api/health');
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as Record<string, unknown>;
      expect(health.ok).toBe(true);
      expect(health.ffmpegAvailable).toBe(true);
      expect(health.sqliteWalMode).toBe(true);

      const rawGemini = 'AIzaSyRealSecretKeyForMaskTest987654';
      const rawVertex = 'AQ.VertexSecretKeyMaskTest123456';

      const putRes = await app.request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          geminiApiKey: rawGemini,
          vertexApiKey: rawVertex,
          vertexProjectId: 'demo-gcp-project',
          maxConcurrency: 3,
        }),
      });
      expect(putRes.status).toBe(200);
      const rawText = await putRes.text();
      expect(rawText).not.toContain(rawGemini);
      expect(rawText).not.toContain(rawVertex);

      const settings = JSON.parse(rawText) as Record<string, unknown>;
      expect(settings.geminiApiConfigured).toBe(true);
      expect(settings.vertexApiConfigured).toBe(true);
      expect(String(settings.geminiApiKeyMasked)).toContain('••••');
      expect(String(settings.vertexApiKeyMasked)).toContain('••••');

      // Re-saving masked placeholders must not erase real keys
      const putRes2 = await app.request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          geminiApiKey: settings.geminiApiKeyMasked,
          maxConcurrency: 4,
        }),
      });
      expect(putRes2.status).toBe(200);
      const settings2 = (await putRes2.json()) as Record<string, unknown>;
      expect(settings2.geminiApiConfigured).toBe(true);
      expect(settings2.maxConcurrency).toBe(4);
    } finally {
      db.close();
    }
  });

  it('enforces Honest Dry-Run Boundary on Module #14 (YouTube Live-Only vs Local MP4 FFmpeg real)', async () => {
    const { db, app } = createIsolatedApp();
    try {
      // YouTube URL without GEMINI_API_KEY MUST return live_only_blocked (NO fake mock JSON!)
      const ytRes = await app.request('/api/ai/reference/extract-dna', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: 'youtube_url',
          youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        }),
      });
      expect(ytRes.status).toBe(200);
      const ytData = (await ytRes.json()) as Record<string, unknown>;
      expect(ytData.mode).toBe('live_only_blocked');
      expect(ytData.liveOnlyRequired).toBe(true);
      expect(ytData.sceneCutTimestampsSec).toEqual([]);

      // Local MP4 runs real FFmpeg scene detection
      const mp4Res = await app.request('/api/ai/reference/extract-dna', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: 'local_mp4',
          sceneThreshold: 0.35,
          generateDemoClipIfMissing: true,
        }),
      });
      expect(mp4Res.status).toBe(200);
      const mp4Data = (await mp4Res.json()) as {
        mode: string;
        liveOnlyRequired: boolean;
        sceneCutTimestampsSec: number[];
      };
      expect(mp4Data.mode).toBe('local_ffmpeg_real');
      expect(mp4Data.liveOnlyRequired).toBe(false);
      expect(mp4Data.sceneCutTimestampsSec.length).toBeGreaterThanOrEqual(2);
    } finally {
      db.close();
    }
  });

  it('runs complete C2 hybrid lifecycle across DB reopen, downloads FlowPack ZIP, generates FFmpeg sample + last_frame.png, streams Range 206, and commits State[N]', async () => {
    const { dir, dbPath, db, app } = createIsolatedApp();
    let runId = '';
    let videoUrl = '';
    let lastFrameUrl = '';
    let takeId = '';

    try {
      // 1. Start seeded C2 workflow -> pauses at c2_flow_bridge
      const startRes = await app.request('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: 'wf_c2_sg2099_drama',
          episodeId: 'ep_sg2099_e2',
          executionMode: 'dry_run',
        }),
      });
      expect(startRes.status).toBe(201);
      const startBody = (await startRes.json()) as {
        run: { id: string; status: string };
        pausedNodeIds: string[];
      };
      runId = startBody.run.id;
      expect(startBody.run.status).toBe('paused_human');
      expect(startBody.pausedNodeIds).toEqual(['c2_flow_bridge']);

      // 2. Bridge Queue lists the paused run
      const qRes = await app.request('/api/bridge/queue');
      expect(qRes.status).toBe(200);
      const qData = (await qRes.json()) as { queue: Array<{ runId: string; shots: unknown[] }> };
      expect(qData.queue.some((q) => q.runId === runId)).toBe(true);

      // 3. Download real FlowProductionPack.zip (check ZIP magic header PK\x03\x04)
      const zipRes = await app.request(`/api/bridge/runs/${runId}/flow-pack`);
      expect(zipRes.status).toBe(200);
      const zipBuf = Buffer.from(await zipRes.arrayBuffer());
      expect(zipBuf.subarray(0, 2).toString('utf-8')).toBe('PK');

      // 4. Generate real local FFmpeg sample take + last_frame.png
      const takeRes = await app.request(`/api/bridge/runs/${runId}/generate-sample-take`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(takeRes.status).toBe(201);
      const takeBody = (await takeRes.json()) as {
        take: { id: string };
        videoUrl: string;
        lastFrameUrl: string;
      };
      takeId = takeBody.take.id;
      videoUrl = takeBody.videoUrl;
      lastFrameUrl = takeBody.lastFrameUrl;
      expect(videoUrl).toMatch(/^\/api\/artifacts\//);
      expect(lastFrameUrl).toMatch(/^\/api\/artifacts\/.*\.png$/);

      // 5. Verify PNG serving, MP4 HTTP 206 Range streaming, and path traversal block
      const pngRes = await app.request(lastFrameUrl);
      expect(pngRes.status).toBe(200);
      expect(pngRes.headers.get('content-type')).toBe('image/png');

      const rangeRes = await app.request(videoUrl, {
        headers: { Range: 'bytes=0-1023' },
      });
      expect(rangeRes.status).toBe(206);
      expect(rangeRes.headers.get('content-range')).toMatch(/^bytes 0-1023\/\d+$/);

      const traversalRes = await app.request('/api/artifacts/..%2F..%2Fpackage.json');
      expect([400, 403, 404]).toContain(traversalRes.status);

      // 6. Honest Continuity Drift Audit in Dry-Run (ffprobe real, visionScored: false! Returns BOTH rubric and audit!)
      const auditRes = await app.request(`/api/bridge/takes/${takeId}/audit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          manualScores: { character_identity: 9, lighting_palette: 8 },
          notes: 'Checked manually in Dry-Run',
        }),
      });
      expect(auditRes.status).toBe(200);
      const auditBody = (await auditRes.json()) as {
        rubric: { mode: string; visionScored: boolean; ffprobeMetrics: { width: number } | null };
        audit: { mode: string; visionScored: boolean; overallScore: number | null; honestNotice: string };
      };
      expect(auditBody.rubric.mode).toBe('dry_run_ffprobe_manual');
      expect(auditBody.rubric.visionScored).toBe(false);
      expect(auditBody.rubric.ffprobeMetrics?.width).toBeGreaterThan(0);
      expect(auditBody.audit.mode).toBe('dry_run_ffprobe_manual');
      expect(auditBody.audit.overallScore).toBe(8.5);
      expect(auditBody.audit.honestNotice).toBeTruthy();

      // Verify reroll + second take orders takes ASC so last element is take #2!
      const rerollRes = await app.request(`/api/bridge/takes/${takeId}/reroll`, { method: 'POST' });
      expect(rerollRes.status).toBe(200);
      const take2Res = await app.request(`/api/bridge/runs/${runId}/generate-sample-take`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(take2Res.status).toBe(201);
      const take2Id = ((await take2Res.json()) as { take: { id: string } }).take.id;

      const qAfterReroll = (await (await app.request('/api/bridge/queue')).json()) as {
        queue: Array<{ runId: string; shots: Array<{ takes: Array<{ id: string; takeNumber: number }> }> }>;
      };
      const shotTakes = qAfterReroll.queue.find((q) => q.runId === runId)?.shots[0]?.takes ?? [];
      expect(shotTakes.length).toBeGreaterThanOrEqual(2);
      expect(shotTakes[shotTakes.length - 1]?.id).toBe(take2Id);
      expect(shotTakes[shotTakes.length - 1]?.takeNumber).toBe(2);

      // 7. Approve latest take (v2)
      const approveRes = await app.request(`/api/bridge/takes/${take2Id}/approve`, {
        method: 'POST',
      });
      expect(approveRes.status).toBe(200);

      // Verify workflowId filter on GET /api/runs isolates C2 runs from C3 runs
      const filteredRuns = (await (
        await app.request('/api/runs?workflowId=wf_c3_coffee_ugc')
      ).json()) as { runs: Array<{ id: string; workflowId: string }> };
      expect(filteredRuns.runs.every((r) => r.workflowId === 'wf_c3_coffee_ugc')).toBe(true);
      expect(filteredRuns.runs.some((r) => r.id === runId)).toBe(false);

      // Verify JSON path traversal guards on /api/ai/reference/extract-dna and /api/bridge/runs/:id/upload-take
      const aiTrav = await app.request('/api/ai/reference/extract-dna', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: 'local_mp4',
          localFilePath: path.resolve(process.cwd(), 'package.json'),
        }),
      });
      expect(aiTrav.status).toBe(403);

      const bridgeTrav = await app.request(`/api/bridge/runs/${runId}/upload-take`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inboxFilePath: path.resolve(process.cwd(), 'package.json'),
        }),
      });
      expect(bridgeTrav.status).toBe(403);
    } finally {
      db.close();
    }

    // 8. Simulate server restart: reopen SQLite WAL DB and mount fresh Hono app!
    const reopenedDb = openDatabase(dbPath);
    try {
      const restartedApp = createApp({
        db: reopenedDb,
        dataDir: dir,
        sseHub: new RunSseHub(),
        autoSeed: false,
      });

      const resumeRes = await restartedApp.request(`/api/runs/${runId}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nodeId: 'c2_flow_bridge',
          decision: 'approved',
          reviewer: 'Director Post-Restart',
          notes: 'Resumed after server reboot',
          checkedItems: ['last_frame_verified'],
        }),
      });
      expect(resumeRes.status).toBe(200);
      const resumedBody = (await resumeRes.json()) as {
        run: { status: string };
        nodeExecutions: Array<{ nodeId: string; status: string; artifacts: Array<{ url?: string }> }>;
      };
      expect(resumedBody.run.status).toBe('completed');

      const postprodNode = resumedBody.nodeExecutions.find((n) => n.nodeId === 'c2_postprod');
      expect(postprodNode?.status).toBe('completed');
      expect(postprodNode?.artifacts.some((a) => a.url?.endsWith('MasterVideo.mp4'))).toBe(true);

      // Confirm State[N] was committed on Episode 2!
      const diffRes = await restartedApp.request('/api/episodes/ep_sg2099_e2/state-diff');
      expect(diffRes.status).toBe(200);
      const diffBody = (await diffRes.json()) as { stateOut: unknown };
      expect(diffBody.stateOut).not.toBeNull();
    } finally {
      reopenedDb.close();
    }
  });

  it('builds & slices 2x2 Contact Sheet PNGs via /api/bible endpoints and runs C3 Matrix & C5 Zero-Gen workflows', async () => {
    const { db, app } = createIsolatedApp();
    try {
      // Bible 2x2 Demo Grid (auto-slices by default for /bible 1-click button!) + explicit slice-grid
      const gridRes = await app.request('/api/bible/assets/asset_linh_char/demo-grid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gridLayout: '2x2' }),
      });
      expect(gridRes.status).toBe(200);
      const gridBody = (await gridRes.json()) as {
        slicedAssets: Array<{ previewUrl: string }>;
        refCeilingWarning: string;
        veoMaxRefs: number;
        omniMaxRefs: number;
      };
      expect(gridBody.slicedAssets).toHaveLength(4);
      expect(gridBody.refCeilingWarning).toBeTruthy();
      expect(gridBody.veoMaxRefs).toBe(3);
      expect(gridBody.omniMaxRefs).toBe(6);

      const sliceRes = await app.request('/api/bible/assets/asset_linh_char/slice-grid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gridLayout: '2x2' }),
      });
      expect(sliceRes.status).toBe(200);
      const sliceBody = (await sliceRes.json()) as {
        slicedAssets: Array<{ previewUrl: string }>;
        veoMaxRefs: number;
        omniMaxRefs: number;
      };
      expect(sliceBody.slicedAssets).toHaveLength(4);
      expect(sliceBody.veoMaxRefs).toBe(3);
      expect(sliceBody.omniMaxRefs).toBe(6);

      const firstTileImg = await app.request(sliceBody.slicedAssets[0]!.previewUrl);
      expect(firstTileImg.status).toBe(200);
      expect(firstTileImg.headers.get('content-type')).toBe('image/png');

      // Run seeded C3 UGC Hook Matrix (parallel Cartesian fork-join)
      const c3RunRes = await app.request('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: 'wf_c3_coffee_ugc',
          executionMode: 'dry_run',
        }),
      });
      expect(c3RunRes.status).toBe(201);
      const c3RunBody = (await c3RunRes.json()) as {
        run: { status: string };
        nodeExecutions: Array<{ nodeId: string; outputJson: Record<string, unknown> | null }>;
      };
      expect(c3RunBody.run.status).toBe('completed');
      const matrixNode = c3RunBody.nodeExecutions.find((n) => n.nodeId === 'c3_matrix_assembler');
      expect(Number(matrixNode?.outputJson?.variantCount ?? 0)).toBeGreaterThanOrEqual(4);

      // Instantiate & run C5 Zero-Video-Gen Hub -> pauses at Gate 3 -> approve -> < $0.50 total!
      const c5Inst = await app.request('/api/cases/C5/instantiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          launchParams: { shortClipCount: 2, targetLanguage: 'en-US', masterHasCenterSafe: true },
        }),
      });
      expect(c5Inst.status).toBe(201);
      const c5WfId = ((await c5Inst.json()) as { workflow: { id: string } }).workflow.id;

      const c5RunRes = await app.request('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflowId: c5WfId, executionMode: 'dry_run' }),
      });
      const c5Run = (await c5RunRes.json()) as {
        run: { id: string; status: string; totalEstimatedCostUsd: number };
        pausedNodeIds: string[];
      };
      expect(c5Run.run.status).toBe('paused_human');
      expect(c5Run.pausedNodeIds).toEqual(['c5_gate3_cultural']);

      const c5ResumedRes = await app.request(`/api/runs/${c5Run.run.id}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nodeId: 'c5_gate3_cultural',
          decision: 'approved',
          reviewer: 'Localization Lead',
          notes: 'EN dub & 9:16 framing verified',
          checkedItems: ['center_safe_ok'],
        }),
      });
      const c5Final = (await c5ResumedRes.json()) as {
        run: { status: string; totalEstimatedCostUsd: number };
      };
      expect(c5Final.run.status).toBe('completed');
      expect(c5Final.run.totalEstimatedCostUsd).toBeLessThan(0.5);
    } finally {
      db.close();
    }
  });

  it('enforces YT private default, blocks FTC testimonial dispatch, exports PublishKit ZIP, and closes Post-Mortem loop into series.next_episode_tuning_json', async () => {
    const { db, app } = createIsolatedApp();
    try {
      // 1. YouTube job requesting "public" MUST be forced to "private"
      const ytCreate = await app.request('/api/distribution', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          episodeId: 'ep_suviet_e2',
          channelId: 'ch_su_viet',
          platform: 'youtube_long',
          title: 'Phòng Tuyến Như Nguyệt 1077',
          thumbnailText: 'PHÒNG TUYẾN 1077',
          privacyStatus: 'public',
        }),
      });
      expect(ytCreate.status).toBe(201);
      const ytJob = ((await ytCreate.json()) as { job: { id: string; privacyStatus: string } }).job;
      expect(ytJob.privacyStatus).toBe('private');

      // 2. Fake First-Person Testimonial (FTC 16 CFR Part 465) MUST be blocked on publish (HTTP 422)
      const ftcCreate = await app.request('/api/distribution', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          episodeId: 'ep_sg2099_e2',
          channelId: 'ch_saigon_2099',
          platform: 'tiktok',
          title: 'Tôi đã dùng 7 ngày khỏi bệnh',
          description: 'Trải nghiệm thật của mình sau 7 ngày sử dụng!',
          thumbnailText: 'KHỎI NGAY',
          commercialDisclosure: {
            isCommercialAd: true,
            brandContentToggle: false,
            hasAdHashtag: false,
            containsSyntheticMedia: true,
            isAigc: true,
            testimonialStyle: 'first_person_testimonial',
            ymylCategory: 'medical',
          },
        }),
      });
      expect(ftcCreate.status).toBe(201);
      const ftcJobId = ((await ftcCreate.json()) as { job: { id: string; status: string } }).job.id;
      const ftcDispatch = await app.request(`/api/distribution/${ftcJobId}/publish`, {
        method: 'POST',
      });
      expect(ftcDispatch.status).toBe(422);

      // 3. Download real PublishKit.zip for valid job
      const kitRes = await app.request('/api/distribution/dist_suviet_e1_yt/publish-kit');
      expect(kitRes.status).toBe(200);
      const kitBuf = Buffer.from(await kitRes.arrayBuffer());
      expect(kitBuf.subarray(0, 2).toString('utf-8')).toBe('PK');

      // 4. Post-Mortem Analytics Loop writes `series.next_episode_tuning_json` in SQLite!
      const pmRes = await app.request('/api/distribution/dist_suviet_e1_yt/post-mortem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          metrics: {
            views: 15200,
            ctrPct: 3.1,
            hookRate3sPct: 48.5,
            avgViewDurationPct: 39.0,
            dropOffSecond: 2.8,
            conversionCount: 0,
            recordedAt: new Date().toISOString(),
          },
          directorObservations: 'Mở đầu cần cut bản đồ sông sớm hơn 1 giây.',
        }),
      });
      expect(pmRes.status).toBe(200);
      const pmBody = (await pmRes.json()) as {
        seriesId: string;
        nextEpisodeTuning: { targetHookWordsMax: number; actionItems: string[] };
      };
      expect(pmBody.seriesId).toBe('series_suviet_s1');
      expect(pmBody.nextEpisodeTuning.targetHookWordsMax).toBe(9);
      expect(pmBody.nextEpisodeTuning.actionItems.length).toBeGreaterThanOrEqual(3);

      // Confirm persisted on GET /api/channels tree!
      const treeRes = await app.request('/api/channels');
      const treeBody = (await treeRes.json()) as {
        channels: Array<{ series: Array<{ id: string; nextEpisodeTuning: { targetHookWordsMax: number } | null }> }>;
      };
      const suVietSeries = treeBody.channels
        .flatMap((ch) => ch.series)
        .find((s) => s.id === 'series_suviet_s1');
      expect(suVietSeries?.nextEpisodeTuning?.targetHookWordsMax).toBe(9);
    } finally {
      db.close();
    }
  });
});
