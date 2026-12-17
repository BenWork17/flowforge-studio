import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import {
  EXPLAINER_CATALOG_CATEGORIES,
  ExplainerProjectSchema,
  ExplainerSceneSchema,
  type ExplainerCatalogResponse,
  type ExplainerProject,
  type ExplainerScene,
} from '@shared/index';
import { openDatabase } from '../server/db/client';
import { initializeSchema } from '../server/db/schema';
import { RunSseHub, type BridgeSseEvent } from '../server/engine/sse-hub';
import { createApp } from '../server/index';
import { buildSmartOfflineExplainer } from '../server/services/explainer-service';
import { probeMedia } from '../server/services/ffmpeg-service';
import { wrapRawPcmToWav } from '../server/services/gemini-adapter';

const execFileAsync = promisify(execFile);

// Third-party affiliate brand strictly excluded from FlowForge Studio MIT clean-room code
const FORBIDDEN_AFFILIATE_REGEX = new RegExp(['re', 'noise'].join(''), 'i');

const tempDirs: string[] = [];

function createIsolatedApp(autoSeed = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowforge-explainer-test-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'flowforge.sqlite');
  const db = openDatabase(dbPath);
  initializeSchema(db);
  const sseHub = new RunSseHub();
  const app = createApp({ db, dataDir: dir, sseHub, autoSeed });
  return { dir, dbPath, db, sseHub, app };
}

function makeTinyWavBuffer(durationSec = 0.25, sampleRate = 24000): Buffer {
  const samples = Math.round(durationSec * sampleRate);
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    const v = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.2;
    pcm.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  return wrapRawPcmToWav(pcm, sampleRate, 1, 16);
}

async function generateMinimalJpegFrame(width = 640, height = 360, colorHex = '0x0f172a'): Promise<Buffer> {
  const { stdout } = await execFileAsync(
    'ffmpeg',
    [
      '-f',
      'lavfi',
      '-i',
      `color=c=${colorHex}:s=${width}x${height}:d=0.1`,
      '-frames:v',
      '1',
      '-f',
      'mjpeg',
      'pipe:1',
    ],
    {
      encoding: 'buffer',
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    },
  );
  return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
}

afterAll(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore transient Windows file lock timing
    }
  }
});

describe('60fps Code Explainer Studio — Catalog, MIT Hygiene, Offline AI Gen, Real FFmpeg 60fps Pipe/Preview & Hybrid FlowForge Bridge', () => {
  // ==========================================================================
  // Test 1 — Catalog, MIT Hygiene & CRUD Persistence + Disk Cleanup
  // ==========================================================================
  it('Test 1: serves 6 styles, 12 renderers, 24 starters across 8 categories with MIT hygiene, and persists/cleans up CRUD projects', async () => {
    const { db, app } = createIsolatedApp(false);
    try {
      // 1. Verify GET /api/explainer/catalog
      const catRes = await app.request('/api/explainer/catalog');
      expect(catRes.status).toBe(200);
      const catalog = (await catRes.json()) as ExplainerCatalogResponse;

      expect(catalog.stylePresets).toHaveLength(6);
      expect(catalog.stylePresets.map((s) => s.id)).toEqual([
        'vox_editorial',
        'kurzgesagt_cosmos',
        'bytebytego_tech',
        'threeblue1brown_math',
        'fern_dossier',
        'shorts_kinetic',
      ]);

      expect(catalog.sceneRenderers).toHaveLength(12);
      expect(new Set(catalog.sceneRenderers.map((r) => r.id)).size).toBe(12);

      expect(catalog.categories).toHaveLength(8);
      expect(catalog.categories).toEqual([...EXPLAINER_CATALOG_CATEGORIES]);

      expect(catalog.templates).toHaveLength(24);
      const categoryCounts = new Map<string, number>();
      for (const tpl of catalog.templates) {
        categoryCounts.set(tpl.category, (categoryCounts.get(tpl.category) ?? 0) + 1);
        expect(tpl.starterScenes.length).toBeGreaterThanOrEqual(3);
        for (const sc of tpl.starterScenes) {
          expect(ExplainerSceneSchema.safeParse(sc).success).toBe(true);
        }
      }
      for (const cat of EXPLAINER_CATALOG_CATEGORIES) {
        expect(categoryCounts.get(cat) ?? 0).toBeGreaterThanOrEqual(1);
      }

      // MIT attribution notice & strict zero affiliate text
      expect(catalog.mitNotice.trim().length).toBeGreaterThan(40);
      expect(catalog.mitNotice).toContain('MIT');
      expect(catalog.mitNotice).toContain('doorlessai/explainer-video');
      expect(FORBIDDEN_AFFILIATE_REGEX.test(JSON.stringify(catalog))).toBe(false);

      // Verify offline generator output also carries zero affiliate strings
      const offlineSample = buildSmartOfflineExplainer({
        topic: 'Cách thức hoạt động của bộ xử lý AI 60fps',
        stylePresetId: 'bytebytego_tech',
        aspectRatio: '16:9',
        targetSceneCount: 6,
        language: 'vi-VN',
        createProject: false,
        fps: 60,
        resolutionTier: '720p',
      });
      expect(FORBIDDEN_AFFILIATE_REGEX.test(JSON.stringify(offlineSample))).toBe(false);

      // 2. Full CRUD: POST -> GET list -> GET by id -> PATCH -> audio artifact -> DELETE & disk cleanup
      const createRes = await app.request('/api/explainer/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Kiến trúc Microservices 60fps',
          topic: 'Giải thích hệ thống hàng đợi bất đồng bộ',
          templateId: 'apple-keynote-bento-launch',
          fps: 60,
          resolutionTier: '720p',
        }),
      });
      expect(createRes.status).toBe(201);
      const createdBody = (await createRes.json()) as { project: ExplainerProject };
      expect(ExplainerProjectSchema.safeParse(createdBody.project).success).toBe(true);
      const projectId = createdBody.project.id;
      expect(projectId).toMatch(/^exp_/);
      expect(createdBody.project.fps).toBe(60);
      expect(createdBody.project.scenes.length).toBeGreaterThanOrEqual(4);

      // Check SQLite persistence directly
      const dbRow = db
        .prepare('SELECT id, title, fps FROM explainer_projects WHERE id = ?')
        .get(projectId) as { id: string; title: string; fps: number } | undefined;
      expect(dbRow?.id).toBe(projectId);
      expect(dbRow?.fps).toBe(60);

      // GET list & GET single
      const listRes = await app.request('/api/explainer/projects');
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as { projects: ExplainerProject[] };
      expect(listBody.projects.some((p) => p.id === projectId)).toBe(true);

      const getRes = await app.request(`/api/explainer/projects/${projectId}`);
      expect(getRes.status).toBe(200);
      const getBody = (await getRes.json()) as { project: ExplainerProject };
      expect(getBody.project.id).toBe(projectId);
      expect(getBody.project.title).toBe('Kiến trúc Microservices 60fps');

      // PATCH update title, style, burnSubtitles, and scene narration
      const updatedScenes: ExplainerScene[] = getBody.project.scenes.map((sc, idx) =>
        idx === 0
          ? {
              ...sc,
              title: 'Mở đầu sắc nét 60fps',
              narrationVi: 'Đây là lời thoại tiếng Việt chuẩn Unicode NFC.',
              durationSec: 2.5,
            }
          : sc,
      );
      const patchRes = await app.request(`/api/explainer/projects/${projectId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Kiến trúc Microservices — Bản Chốt',
          stylePresetId: 'bytebytego_tech',
          burnSubtitles: true,
          scenes: updatedScenes,
        }),
      });
      expect(patchRes.status).toBe(200);
      const patchBody = (await patchRes.json()) as { project: ExplainerProject };
      expect(patchBody.project.title).toBe('Kiến trúc Microservices — Bản Chốt');
      expect(patchBody.project.stylePresetId).toBe('bytebytego_tech');
      expect(patchBody.project.burnSubtitles).toBe(true);
      expect(patchBody.project.scenes[0]?.title).toBe('Mở đầu sắc nét 60fps');

      // Attach a real audio artifact inside the project folder so we can verify DELETE cleans disk
      const wavBuf = makeTinyWavBuffer(0.25);
      const form = new FormData();
      form.append('kind', 'voiceover');
      form.append('file', new File([new Uint8Array(wavBuf)], 'vo_test.wav', { type: 'audio/wav' }));
      const audioRes = await app.request(`/api/explainer/projects/${projectId}/audio`, {
        method: 'POST',
        body: form,
      });
      expect(audioRes.status).toBe(201);
      const audioBody = (await audioRes.json()) as { filePath: string; project: ExplainerProject };
      const projectArtifactDir = path.dirname(audioBody.filePath);
      expect(fs.existsSync(audioBody.filePath)).toBe(true);
      expect(fs.existsSync(projectArtifactDir)).toBe(true);

      // DELETE project -> verify DB removal + disk artifact cleanup + 404 on subsequent GET
      const delRes = await app.request(`/api/explainer/projects/${projectId}`, {
        method: 'DELETE',
      });
      expect(delRes.status).toBe(200);
      expect(await delRes.json()).toEqual({ deleted: true, id: projectId });

      expect(fs.existsSync(audioBody.filePath)).toBe(false);
      expect(fs.existsSync(projectArtifactDir)).toBe(false);

      const afterGetRes = await app.request(`/api/explainer/projects/${projectId}`);
      expect(afterGetRes.status).toBe(404);
      const dbRowAfter = db
        .prepare('SELECT id FROM explainer_projects WHERE id = ?')
        .get(projectId);
      expect(dbRowAfter).toBeUndefined();
    } finally {
      db.close();
    }
  });

  // ==========================================================================
  // Test 2 — AI / Smart Offline Multi-Scene Generation
  // ==========================================================================
  it('Test 2: generates schema-compliant 4-8 scenes via offline fallback for vox_editorial, bytebytego_tech, and shorts_kinetic (9:16)', async () => {
    const prevGeminiKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    const { db, app } = createIsolatedApp(false);
    try {
      // 1. vox_editorial (16:9, finance/geopolitics -> mapPins & bars)
      const voxRes = await app.request('/api/explainer/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: 'Chuỗi cung ứng bán dẫn và tuyến thương mại eo biển châu Á',
          stylePresetId: 'vox_editorial',
          aspectRatio: '16:9',
          targetSceneCount: 5,
          language: 'vi-VN',
        }),
      });
      expect(voxRes.status).toBe(200);
      const vox = (await voxRes.json()) as {
        mode: string;
        stylePresetId: string;
        aspectRatio: string;
        scenes: ExplainerScene[];
        totalDurationSec: number;
      };
      expect(vox.mode).toBe('smart_offline');
      expect(vox.stylePresetId).toBe('vox_editorial');
      expect(vox.aspectRatio).toBe('16:9');
      expect(vox.scenes).toHaveLength(5);
      expect(vox.scenes[0]?.templateId).toBe('hook_kinetic');
      expect(vox.scenes[vox.scenes.length - 1]?.templateId).toBe('cta_takeaway_card');
      for (const sc of vox.scenes) {
        expect(ExplainerSceneSchema.safeParse(sc).success).toBe(true);
        expect(sc.narrationVi.trim().length).toBeGreaterThan(10);
      }
      expect(vox.scenes.some((s) => (s.data.mapPins?.length ?? 0) >= 3)).toBe(true);
      expect(vox.scenes.some((s) => (s.data.bars?.length ?? 0) >= 3)).toBe(true);

      // 2. bytebytego_tech (16:9, AI/Tech -> nodes/edges, codeLines, bars)
      const techRes = await app.request('/api/explainer/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: 'Kiến trúc LLM Agent, RAG server và tối ưu code TypeScript trên GPU',
          stylePresetId: 'bytebytego_tech',
          aspectRatio: '16:9',
          targetSceneCount: 6,
          language: 'vi-VN',
        }),
      });
      expect(techRes.status).toBe(200);
      const tech = (await techRes.json()) as {
        mode: string;
        stylePresetId: string;
        scenes: ExplainerScene[];
      };
      expect(tech.mode).toBe('smart_offline');
      expect(tech.stylePresetId).toBe('bytebytego_tech');
      expect(tech.scenes).toHaveLength(6);
      for (const sc of tech.scenes) {
        expect(ExplainerSceneSchema.safeParse(sc).success).toBe(true);
        expect(sc.narrationVi.trim().length).toBeGreaterThan(10);
      }
      expect(tech.scenes.some((s) => (s.data.nodes?.length ?? 0) >= 3 && (s.data.edges?.length ?? 0) >= 2)).toBe(true);
      expect(tech.scenes.some((s) => (s.data.codeLines?.length ?? 0) >= 3)).toBe(true);
      expect(tech.scenes.some((s) => (s.data.bars?.length ?? 0) >= 3)).toBe(true);

      // 3. shorts_kinetic (9:16, createProject: true -> structured kpiCards & compareLeft/Right)
      const shortsRes = await app.request('/api/explainer/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: '3 nguyên tắc tập trung sâu giúp làm việc hiệu quả gấp đôi mỗi ngày',
          stylePresetId: 'shorts_kinetic',
          aspectRatio: '9:16',
          targetSceneCount: 4,
          language: 'vi-VN',
          createProject: true,
          fps: 60,
          resolutionTier: '720p',
        }),
      });
      expect(shortsRes.status).toBe(201);
      const shorts = (await shortsRes.json()) as {
        mode: string;
        stylePresetId: string;
        aspectRatio: string;
        scenes: ExplainerScene[];
        project?: ExplainerProject;
      };
      expect(shorts.mode).toBe('smart_offline');
      expect(shorts.stylePresetId).toBe('shorts_kinetic');
      expect(shorts.aspectRatio).toBe('9:16');
      expect(shorts.scenes).toHaveLength(4);
      for (const sc of shorts.scenes) {
        expect(ExplainerSceneSchema.safeParse(sc).success).toBe(true);
        expect(sc.narrationVi.trim().length).toBeGreaterThan(10);
      }
      expect(shorts.scenes.some((s) => (s.data.kpiCards?.length ?? 0) >= 3)).toBe(true);
      expect(shorts.scenes.some((s) => Boolean(s.data.compareLeft && s.data.compareRight))).toBe(true);
      expect(shorts.project).toBeDefined();
      expect(shorts.project?.aspectRatio).toBe('9:16');
      expect(ExplainerProjectSchema.safeParse(shorts.project).success).toBe(true);

      // Strict affiliate hygiene across all generated payloads
      expect(FORBIDDEN_AFFILIATE_REGEX.test(JSON.stringify({ vox, tech, shorts }))).toBe(false);
    } finally {
      db.close();
      if (prevGeminiKey !== undefined) {
        process.env.GEMINI_API_KEY = prevGeminiKey;
      }
    }
  });

  // ==========================================================================
  // Test 3 — Real Local FFmpeg 60fps Server Preview + Vietnamese .ass Burn-In
  // ==========================================================================
  it(
    'Test 3: renders real 60fps H.264 720p preview with audio and Vietnamese UTF-8 NFC .ass subtitle burn-in via local FFmpeg',
    async () => {
      const { db, app } = createIsolatedApp(false);
      try {
        const createRes = await app.request('/api/explainer/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Thử nghiệm 60fps Tiếng Việt',
            topic: 'Kiểm định tốc độ khung hình 60fps và phụ đề ASS tiếng Việt',
            stylePresetId: 'vox_editorial',
            aspectRatio: '16:9',
            fps: 60,
            resolutionTier: '720p',
            scenes: [
              {
                id: 'sc_prev_1',
                index: 0,
                templateId: 'hook_kinetic',
                eyebrow: 'THỬ NGHIỆM 60FPS',
                title: 'Kiểm Tra Khung Hình 60FPS Thực Tế',
                subtitle: 'Động cơ FFmpeg cục bộ không tốn credit API',
                bullets: [],
                metricLabel: 'TỐC ĐỘ',
                metricValue: '60 FPS',
                narrationVi: 'Kiểm chứng tiếng Việt chuẩn dấu: ă â đ ê ô ơ ư ở 60 khung hình mỗi giây.',
                durationSec: 2,
                transition: 'fade',
                seed: 1001,
                data: {},
              },
              {
                id: 'sc_prev_2',
                index: 1,
                templateId: 'cta_takeaway_card',
                eyebrow: 'KẾT QUẢ',
                title: 'Phụ Đề ASS Đốt Cứng Sắc Nét',
                subtitle: 'Đồng bộ hoàn hảo với âm thanh stereo AAC',
                bullets: ['Chuẩn H.264 yuv420p', 'Phụ đề Unicode NFC không vỡ dấu'],
                narrationVi: 'Phụ đề tiếng Việt hiển thị rõ nét trên nền video 720p mượt mà.',
                durationSec: 2,
                transition: 'fade',
                seed: 1098,
                data: {},
              },
            ],
          }),
        });
        expect(createRes.status).toBe(201);
        const { project } = (await createRes.json()) as { project: ExplainerProject };

        const previewRes = await app.request(`/api/explainer/projects/${project.id}/render-preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fps: 60,
            resolutionTier: '720p',
            burnSubtitles: true,
            subtitlePreset: 'cinema_16_9',
          }),
        });
        expect(previewRes.status).toBe(200);
        const preview = (await previewRes.json()) as {
          ok: boolean;
          project: ExplainerProject;
          videoUrl: string;
          burnedVideoUrl: string | null;
          srtUrl: string | null;
          assUrl: string | null;
        };
        expect(preview.ok).toBe(true);
        expect(preview.videoUrl).toContain('/api/artifacts/');
        expect(preview.burnedVideoUrl).toContain('/api/artifacts/');
        expect(preview.srtUrl).toContain('.srt');
        expect(preview.assUrl).toContain('.ass');

        const cleanPath = preview.project.outputVideoPath!;
        const burnedPath = preview.project.burnedVideoPath!;
        const srtPath = preview.project.srtPath!;
        const assPath = preview.project.assPath!;

        expect(fs.existsSync(cleanPath)).toBe(true);
        expect(fs.existsSync(burnedPath)).toBe(true);
        expect(fs.existsSync(srtPath)).toBe(true);
        expect(fs.existsSync(assPath)).toBe(true);

        // Verify Vietnamese NFC subtitles written properly
        const srtContent = fs.readFileSync(srtPath, 'utf-8');
        const assContent = fs.readFileSync(assPath, 'utf-8');
        expect(srtContent).toContain('ă â đ ê ô ơ ư');
        expect(assContent).toContain('ă â đ ê ô ơ ư');
        expect(assContent).toContain('Dialogue:');

        // Probe real clean MP4 & burned MP4 with ffprobe
        const cleanMetrics = await probeMedia(cleanPath);
        expect(cleanMetrics.codec).toBe('h264');
        expect(cleanMetrics.fps).toBeGreaterThanOrEqual(59);
        expect(cleanMetrics.fps).toBeLessThanOrEqual(61);
        expect(cleanMetrics.width).toBe(1280);
        expect(cleanMetrics.height).toBe(720);
        expect(cleanMetrics.hasAudio).toBe(true);
        expect(cleanMetrics.durationSec).toBeGreaterThanOrEqual(3.5);

        const burnedMetrics = await probeMedia(burnedPath);
        expect(burnedMetrics.codec).toBe('h264');
        expect(burnedMetrics.fps).toBeGreaterThanOrEqual(59);
        expect(burnedMetrics.fps).toBeLessThanOrEqual(61);
        expect(burnedMetrics.width).toBe(1280);
        expect(burnedMetrics.height).toBe(720);
        expect(burnedMetrics.hasAudio).toBe(true);
        expect(burnedMetrics.fileSizeBytes).toBeGreaterThan(0);
      } finally {
        db.close();
      }
    },
    45_000,
  );

  // ==========================================================================
  // Test 4 — Real Streaming MJPEG Pipe 60fps Render + Concurrency Guard (429)
  // ==========================================================================
  it(
    'Test 4: streams 30 real MJPEG frames through start -> chunk -> finish into real 60fps H.264 MP4 and enforces 429 concurrency guard + clean abort',
    async () => {
      const { db, app } = createIsolatedApp(false);
      const openSessionsToAbort: string[] = [];
      try {
        const createRes = await app.request('/api/explainer/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Streaming MJPEG Pipe 60fps Test',
            topic: 'Kiểm thử luồng MJPEG trực tiếp vào FFmpeg',
            stylePresetId: 'bytebytego_tech',
            aspectRatio: '16:9',
            fps: 60,
            resolutionTier: '720p',
          }),
        });
        expect(createRes.status).toBe(201);
        const { project } = (await createRes.json()) as { project: ExplainerProject };

        // Generate real minimal valid JPEG frame via FFmpeg and concatenate 30 frames (2 chunks x 15 frames)
        const singleJpeg = await generateMinimalJpegFrame(640, 360, '0x0d1117');
        expect(singleJpeg.length).toBeGreaterThan(100);
        expect(singleJpeg[0]).toBe(0xff);
        expect(singleJpeg[1]).toBe(0xd8);

        const chunkA = Buffer.concat(Array.from({ length: 15 }, () => singleJpeg));
        const chunkB = Buffer.concat(Array.from({ length: 15 }, () => singleJpeg));

        // 1. Start streaming session (60fps)
        const startRes = await app.request('/api/explainer/render/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId: project.id,
            width: 640,
            height: 360,
            fps: 60,
            totalFrames: 30,
            includeVoiceover: false,
            burnSubtitles: false,
          }),
        });
        expect(startRes.status).toBe(201);
        const started = (await startRes.json()) as {
          sessionId: string;
          fps: number;
          width: number;
          height: number;
        };
        expect(started.sessionId).toMatch(/^erend_/);
        expect(started.fps).toBe(60);

        // 2. Push chunks of concatenated JPEG frames
        const chunk1Res = await app.request(`/api/explainer/render/${started.sessionId}/chunk`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: new Uint8Array(chunkA),
        });
        expect(chunk1Res.status).toBe(200);
        const chunk1Body = (await chunk1Res.json()) as {
          ok: boolean;
          chunksReceived: number;
          estimatedFramesReceived: number;
        };
        expect(chunk1Body.ok).toBe(true);
        expect(chunk1Body.chunksReceived).toBe(1);
        expect(chunk1Body.estimatedFramesReceived).toBeGreaterThanOrEqual(15);

        const chunk2Res = await app.request(`/api/explainer/render/${started.sessionId}/chunk`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: new Uint8Array(chunkB),
        });
        expect(chunk2Res.status).toBe(200);
        const chunk2Body = (await chunk2Res.json()) as {
          ok: boolean;
          chunksReceived: number;
          estimatedFramesReceived: number;
        };
        expect(chunk2Body.ok).toBe(true);
        expect(chunk2Body.chunksReceived).toBe(2);
        expect(chunk2Body.estimatedFramesReceived).toBeGreaterThanOrEqual(30);

        // 3. Finish session & verify real 60fps H.264 MP4 via ffprobe
        const finishRes = await app.request(`/api/explainer/render/${started.sessionId}/finish`, {
          method: 'POST',
        });
        expect(finishRes.status).toBe(200);
        const finished = (await finishRes.json()) as {
          ok: boolean;
          videoUrl: string;
          project: ExplainerProject;
          metrics: { codec: string; fps: number; renderMethod?: string };
        };
        expect(finished.ok).toBe(true);
        expect(finished.videoUrl).toContain('/api/artifacts/');
        expect(finished.metrics.renderMethod).toBe('canvas_mjpeg_pipe');

        const outPath = finished.project.outputVideoPath!;
        expect(fs.existsSync(outPath)).toBe(true);
        const probed = await probeMedia(outPath);
        expect(probed.codec).toBe('h264');
        expect(probed.fps).toBeGreaterThanOrEqual(59);
        expect(probed.fps).toBeLessThanOrEqual(61);
        expect(probed.width).toBe(640);
        expect(probed.height).toBe(360);
        expect(probed.hasAudio).toBe(true);
        expect(probed.durationSec).toBeGreaterThanOrEqual(0.4);

        // 4. Concurrency guard (MAX_EXPLAINER_CONCURRENT_SESSIONS = 2) -> 3rd returns 429, abort releases slots
        const s1Res = await app.request('/api/explainer/render/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId: project.id,
            width: 640,
            height: 360,
            fps: 60,
            totalFrames: 30,
          }),
        });
        expect(s1Res.status).toBe(201);
        const s1Id = ((await s1Res.json()) as { sessionId: string }).sessionId;
        openSessionsToAbort.push(s1Id);

        const s2Res = await app.request('/api/explainer/render/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId: project.id,
            width: 640,
            height: 360,
            fps: 60,
            totalFrames: 30,
          }),
        });
        expect(s2Res.status).toBe(201);
        const s2Id = ((await s2Res.json()) as { sessionId: string }).sessionId;
        openSessionsToAbort.push(s2Id);

        const s3Res = await app.request('/api/explainer/render/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId: project.id,
            width: 640,
            height: 360,
            fps: 60,
            totalFrames: 30,
          }),
        });
        expect(s3Res.status).toBe(429);
        const s3Err = (await s3Res.json()) as { code: string };
        expect(s3Err.code).toBe('RENDER_CONCURRENCY_LIMIT');

        // Clean abort releases sessions
        const abort1Res = await app.request(`/api/explainer/render/${s1Id}/abort`, { method: 'POST' });
        expect(abort1Res.status).toBe(200);
        expect(await abort1Res.json()).toEqual({ ok: true, aborted: true });
        openSessionsToAbort.splice(openSessionsToAbort.indexOf(s1Id), 1);

        const abort2Res = await app.request(`/api/explainer/render/${s2Id}/abort`, { method: 'POST' });
        expect(abort2Res.status).toBe(200);
        expect(await abort2Res.json()).toEqual({ ok: true, aborted: true });
        openSessionsToAbort.splice(openSessionsToAbort.indexOf(s2Id), 1);

        // Confirm slot is open again after abort
        const s4Res = await app.request('/api/explainer/render/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId: project.id,
            width: 640,
            height: 360,
            fps: 60,
            totalFrames: 15,
          }),
        });
        expect(s4Res.status).toBe(201);
        const s4Id = ((await s4Res.json()) as { sessionId: string }).sessionId;
        openSessionsToAbort.push(s4Id);
      } finally {
        for (const sid of openSessionsToAbort) {
          try {
            await app.request(`/api/explainer/render/${sid}/abort`, { method: 'POST' });
          } catch {
            // ignore cleanup errors
          }
        }
        db.close();
      }
    },
    45_000,
  );

  // ==========================================================================
  // Test 5 — Hybrid FlowForge Bridge (attach-to-shot) & Standalone HTML Export
  // ==========================================================================
  it(
    'Test 5: attaches 60fps Explainer MP4 to real Episode/Shot with $0 cost, 0 watermark, clean last_frame.png continuity, and exports standalone window.seekTo HTML',
    async () => {
      const { db, sseHub, app } = createIsolatedApp(false);
      const bridgeEvents: BridgeSseEvent[] = [];
      const unsubscribe = sseHub.subscribeBridge((ev) => {
        bridgeEvents.push(ev);
      });

      try {
        // 1. Create real Channel -> Series -> Episode -> Shot
        const chRes = await app.request('/api/channels', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Hybrid Explainer Cinema Channel',
            niche: 'Tech Documentary',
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
            title: 'Series Hybrid Veo + Explainer',
            defaultCaseId: 'C1',
            aspectRatio: '16:9',
            targetDurationSec: 60,
          }),
        });
        expect(srRes.status).toBe(201);
        const seriesId = ((await srRes.json()) as { series: { id: string } }).series.id;

        const epRes = await app.request('/api/episodes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            seriesId,
            title: 'Tập 1: Khi Veo Cinema Gặp Đồ Họa 60fps',
            hookText: 'Cắt cảnh mượt từ điện ảnh sang biểu đồ sắc nét.',
            scriptText: 'Cắt cảnh mượt từ điện ảnh sang biểu đồ sắc nét không tốn phí API.',
            thumbnailTitle: 'HYBRID 60FPS',
          }),
        });
        expect(epRes.status).toBe(201);
        const episodeId = ((await epRes.json()) as { episode: { id: string } }).episode.id;

        const shotRes = await app.request(`/api/episodes/${episodeId}/shots`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            shotCode: 'E01-SH02',
            aspectRatio: '16:9',
            durationSec: 4,
            narrationVi: 'Biểu đồ đối chiếu chi phí sản xuất giữa hai động cơ.',
            subtitleText: 'Biểu đồ đối chiếu chi phí sản xuất',
            subject: 'Animated data comparison graphic',
            action: 'Clean 60fps motion reveal',
            compiledPrompt: 'Clean 16:9 editorial motion graphic explaining production cost breakdown.',
          }),
        });
        expect(shotRes.status).toBe(201);
        const shotId = ((await shotRes.json()) as { shot: { id: string } }).shot.id;

        // 2. Create Explainer project & render real 60fps MP4
        const expCreateRes = await app.request('/api/explainer/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Biểu Đồ Chi Phí Hybrid 60fps',
            topic: 'So sánh chi phí Veo và Code Explainer 60fps',
            stylePresetId: 'bytebytego_tech',
            aspectRatio: '16:9',
            fps: 60,
            resolutionTier: '720p',
            scenes: [
              {
                id: 'sc_hb_1',
                index: 0,
                templateId: 'bar_chart_race',
                eyebrow: 'SO SÁNH CHI PHÍ',
                title: 'Code Explainer 60fps: $0 Phí API',
                subtitle: 'Kết hợp với cảnh điện ảnh Google Flow',
                bullets: [],
                narrationVi: 'Cảnh đồ họa giải thích 60fps tốn đúng 0 đô la và 0 credit Google Flow.',
                durationSec: 2,
                transition: 'fade',
                seed: 2026,
                data: {
                  bars: [
                    { label: 'Code Explainer 60fps', value: 0, unit: '$', highlight: true },
                    { label: 'AI Video Clip', value: 12, unit: '$' },
                  ],
                },
              },
            ],
          }),
        });
        expect(expCreateRes.status).toBe(201);
        const { project } = (await expCreateRes.json()) as { project: ExplainerProject };

        const renderRes = await app.request(`/api/explainer/projects/${project.id}/render-preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fps: 60, resolutionTier: '720p', burnSubtitles: false }),
        });
        expect(renderRes.status).toBe(200);

        // 3. Attach rendered Explainer MP4 to the real Episode/Shot
        const attachRes = await app.request(`/api/explainer/projects/${project.id}/attach-to-shot`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            episodeId,
            shotId,
            approveImmediately: true,
          }),
        });
        expect(attachRes.status).toBe(201);
        const attached = (await attachRes.json()) as {
          ok: boolean;
          episodeId: string;
          shotId: string;
          shotCode: string;
          shotCreated: boolean;
          takeId: string;
          takeNumber: number;
          engineTrack: string;
          modelId: string;
          approved: boolean;
          videoUrl: string;
          lastFrameUrl: string;
        };
        expect(attached.ok).toBe(true);
        expect(attached.episodeId).toBe(episodeId);
        expect(attached.shotId).toBe(shotId);
        expect(attached.shotCreated).toBe(false);
        expect(attached.engineTrack).toBe('code_explainer_60fps');
        expect(attached.modelId).toBe('explainer-canvas-60fps');
        expect(attached.approved).toBe(true);
        expect(attached.videoUrl).toContain('/api/artifacts/takes/');
        expect(attached.lastFrameUrl).toContain('_last_frame.png');

        // Verify SQLite render_takes & shots rows directly
        const takeRow = db
          .prepare(
            `SELECT id, shot_id, engine_track, model_id, file_path, last_frame_path,
                    status, visible_watermark_risk, estimated_cost_usd, flow_credits_used
             FROM render_takes WHERE id = ?`,
          )
          .get(attached.takeId) as
          | {
              id: string;
              shot_id: string;
              engine_track: string;
              model_id: string;
              file_path: string;
              last_frame_path: string;
              status: string;
              visible_watermark_risk: number;
              estimated_cost_usd: number;
              flow_credits_used: number;
            }
          | undefined;

        expect(takeRow).toBeDefined();
        expect(takeRow?.shot_id).toBe(shotId);
        expect(takeRow?.engine_track).toBe('code_explainer_60fps');
        expect(takeRow?.model_id).toBe('explainer-canvas-60fps');
        expect(takeRow?.visible_watermark_risk).toBe(0);
        expect(takeRow?.estimated_cost_usd).toBe(0);
        expect(takeRow?.flow_credits_used).toBe(0);
        expect(takeRow?.status).toBe('approved');

        const shotRow = db
          .prepare('SELECT selected_take_id, status FROM shots WHERE id = ?')
          .get(shotId) as { selected_take_id: string | null; status: string } | undefined;
        expect(shotRow?.selected_take_id).toBe(attached.takeId);
        expect(shotRow?.status).toBe('approved');

        // Verify copied take MP4 (60fps H.264) & real last_frame.png extracted for Shot N+1 continuity
        expect(fs.existsSync(takeRow!.file_path)).toBe(true);
        expect(fs.existsSync(takeRow!.last_frame_path)).toBe(true);
        expect(takeRow!.last_frame_path.endsWith('_last_frame.png')).toBe(true);

        const pngHeader = fs.readFileSync(takeRow!.last_frame_path).subarray(0, 8);
        expect(pngHeader[0]).toBe(0x89);
        expect(pngHeader[1]).toBe(0x50); // P
        expect(pngHeader[2]).toBe(0x4e); // N
        expect(pngHeader[3]).toBe(0x47); // G

        const takeMetrics = await probeMedia(takeRow!.file_path);
        expect(takeMetrics.codec).toBe('h264');
        expect(takeMetrics.fps).toBeGreaterThanOrEqual(59);
        expect(takeMetrics.fps).toBeLessThanOrEqual(61);

        // Verify Bridge SSE notifications were emitted
        expect(bridgeEvents.some((e) => e.type === 'take_ingested' && e.takeId === attached.takeId)).toBe(true);
        expect(bridgeEvents.some((e) => e.type === 'take_approved' && e.takeId === attached.takeId)).toBe(true);

        // 4. Verify GET /api/explainer/projects/:id/export-html (standalone window.seekTo + MIT + 0 affiliate)
        const htmlRes = await app.request(`/api/explainer/projects/${project.id}/export-html`);
        expect(htmlRes.status).toBe(200);
        expect(htmlRes.headers.get('content-type')).toContain('text/html');
        expect(htmlRes.headers.get('content-disposition')).toContain('.html');

        const html = await htmlRes.text();
        expect(html).toContain('<!DOCTYPE html>');
        expect(html).toContain('<canvas id="stage"');
        expect(html).toContain('window.seekTo');
        expect(html).toContain('window.EXPLAINER_META');
        expect(html).toContain('MIT');
        expect(html).toContain('doorlessai/explainer-video');
        expect(html).toContain('Biểu Đồ Chi Phí Hybrid 60fps');
        expect(html).not.toMatch(/<script[^>]+src=["']https?:\/\//i);
        expect(FORBIDDEN_AFFILIATE_REGEX.test(html)).toBe(false);
      } finally {
        unsubscribe();
        db.close();
      }
    },
    45_000,
  );
});
