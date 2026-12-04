import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findPromptJargonLeaks } from '@shared/index';
import { openDatabase } from '../server/db/client';
import { RunSseHub, type BridgeSseEvent } from '../server/engine/sse-hub';
import { createApp } from '../server/index';

const tempDirs: string[] = [];

// Minimal valid 1x1 PNG binary (signature + IHDR + IDAT + IEND)
const TINY_VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cf0000000400015d55290d0000000049454e44ae426082',
  'hex',
);

function createIsolatedApp(autoSeed = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowforge-autopilot-test-'));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'flowforge.sqlite');
  const db = openDatabase(dbPath);
  const sseHub = new RunSseHub();
  const app = createApp({ db, dataDir: dir, sseHub, autoSeed });
  return { dir, dbPath, db, sseHub, app };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore transient Windows locks
    }
  }
});

describe('AI Autopilot, Multi-Hop DAG Engine Fixes, Zero Jargon Leaks, Full CRUD & Clear-Demo', () => {
  it('enforces Zero Jargon Leak Guard across Autopilot Offline, Parse-Import, Rewrite-Shot, and C1/C2/C3/C6 DAG runs (plus standalone episodeId=null)', async () => {
    const { db, app } = createIsolatedApp();
    try {
      // 1. Autopilot Offline plan for CEO Drama -> 0 jargon leaks, 0 Saigon 2099 leaks
      const planRes = await app.request('/api/ai/autopilot/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'new_series',
          topic: 'Phim Tình Cảm Drama Tổng Tài — hợp đồng hôn nhân đêm mưa',
          caseId: 'C2',
          aspectRatio: '9:16',
          durationSec: 45,
          shotCount: 5,
          audioMode: 'voiceover_first',
        }),
      });
      expect(planRes.status).toBe(200);
      const plan = (await planRes.json()) as {
        modeUsed: string;
        channelName: string;
        seriesTitle: string;
        jargonLeaks: string[];
        shots: Array<{ compiledPrompt: string }>;
      };
      expect(plan.modeUsed).toBe('smart_offline');
      expect(plan.jargonLeaks).toEqual([]);
      expect(plan.shots).toHaveLength(5);
      for (const s of plan.shots) {
        expect(findPromptJargonLeaks(s.compiledPrompt), s.compiledPrompt).toEqual([]);
        expect(s.compiledPrompt.toLowerCase()).not.toContain('saigon 2099');
        expect(s.compiledPrompt.toLowerCase()).not.toContain('cyberpunk');
      }

      // 2. Parse-Import strips dirty raw LLM code leaks (dolly_in, voiceover_first TTS track, boilerplate, ..)
      const dirtyRawJson = JSON.stringify({
        channelName: 'Phim Ngắn Ngôn Tình',
        seriesTitle: 'Bản Hợp Đồng Đêm Mưa',
        episodeTitle: 'Tập 1: Ánh Mắt Phòng Họp',
        hookText: 'Hợp đồng hôn nhân đặt ngay trước mặt cô thư ký.',
        thumbnailText: 'HỢP ĐỒNG ĐÊM MƯA',
        scriptText: 'Giữa phòng họp kính tầng 40, Minh Quân đẩy tập hồ sơ về phía Hạ Vy.',
        cliffhangerHook: 'Anh bất ngờ gọi đúng tên chiếc nhẫn bạc cô giấu suốt năm năm.',
        styleToken: '35mm romantic urban drama. Model: nano-banana-2.1 ($0.0336/1K).',
        lightingLock: 'warm golden office tungsten',
        characters: [
          {
            tempKey: 'ceo',
            name: 'Minh Quân',
            assetType: 'character',
            roleTag: 'TỔNG TÀI',
            promptToken: 'Sharp Vietnamese CEO in tailored charcoal suit',
            imagePrompt: 'Photorealistic portrait Model: nano-banana-2.1 ($0.0336/1K).',
          },
        ],
        shots: [
          {
            shotCode: 'E01-SH01',
            title: 'Mở màn phòng họp',
            vietnameseNarration: 'Minh Quân nhìn thẳng Hạ Vy.',
            subject: 'Primary visual subject for E01-SH01',
            action: 'Cảnh mở đầu thiết lập bối cảnh.. pushing contract across glass table',
            environment: 'Locked scene location from Visual Bible',
            cameraMovement: 'dolly_in',
            lighting: 'warm rim lighting',
            flowMode: 'ingredients_to_video',
            durationSec: 6,
            audioMode: 'voiceover_first',
            referenceTempKeys: ['ceo'],
            compiledPrompt:
              '35mm realism, dolly_in shot: Cảnh mở đầu thiết lập bối cảnh.. product_plate on desk. Ambient SFX only (voiceover_first TTS track).',
          },
        ],
      });

      const parseRes = await app.request('/api/ai/autopilot/parse-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: `\`\`\`json\n${dirtyRawJson}\n\`\`\`` }),
      });
      expect(parseRes.status).toBe(200);
      const parsed = (await parseRes.json()) as {
        jargonLeaks: string[];
        shots: Array<{ compiledPrompt: string }>;
      };
      expect(parsed.jargonLeaks).toEqual([]);
      expect(findPromptJargonLeaks(parsed.shots[0]!.compiledPrompt)).toEqual([]);

      // 3. Rewrite-Shot produces 0 jargon leaks even when input had raw tokens
      const rewriteRes = await app.request('/api/ai/autopilot/rewrite-shot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shot: {
            shotCode: 'E01-SH01',
            title: 'Cao trào thang máy',
            vietnameseNarration: 'Cửa thang máy khép lại.',
            subject: 'Vietnamese CEO Minh Quan and secretary Ha Vy',
            action: 'standing silently under warm elevator light',
            environment: 'luxury glass elevator',
            cameraMovement: 'dolly_in',
            lighting: 'warm dramatic key light',
            flowMode: 'ingredients_to_video',
            durationSec: 6,
            audioMode: 'voiceover_first',
            referenceTempKeys: ['ceo'],
            compiledPrompt: 'dolly_in shot (voiceover_first TTS track)..',
          },
          instruction: 'Làm góc máy chậm và kịch tính hơn khi cửa thang máy đóng lại',
          aspectRatio: '9:16',
          caseId: 'C2',
        }),
      });
      expect(rewriteRes.status).toBe(200);
      const rewritten = (await rewriteRes.json()) as {
        jargonLeaks: string[];
        shot: { compiledPrompt: string };
      };
      expect(rewritten.jargonLeaks).toEqual([]);
      expect(findPromptJargonLeaks(rewritten.shot.compiledPrompt)).toEqual([]);

      // 4. Multi-hop C2 DAG run: `c2_shot_director` receives `bibleOut` + `scriptOut` across `c2_contact_sheet`!
      // Create a fresh episode with 0 pre-existing shots on ch_saigon_2099 so we inspect real director output
      const epNewRes = await app.request('/api/episodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seriesId: 'series_sg2099_s1',
          title: 'Tập 3: Dữ Liệu Ngầm Sông Sài Gòn',
          hookText: 'Cửa hầm ngầm bật mở đúng lúc mưa ngừng rơi.',
          scriptText:
            'Cửa hầm ngầm bật mở đúng lúc mưa ngừng rơi. Linh chiếu đèn lên bảng điều khiển phủ đầy rêu xanh. Khang phát hiện mã khóa trùng khớp hoàn toàn với cánh tay titan của mình. Tín hiệu khẩn cấp đột ngột vang lên từ tầng sâu nhất.',
          thumbnailTitle: 'HẦM NGẦM 2099',
        }),
      });
      expect(epNewRes.status).toBe(201);
      const epNewId = ((await epNewRes.json()) as { episode: { id: string } }).episode.id;

      const c2RunRes = await app.request('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: 'wf_c2_sg2099_drama',
          episodeId: epNewId,
          executionMode: 'dry_run',
        }),
      });
      expect(c2RunRes.status).toBe(201);
      const c2Body = (await c2RunRes.json()) as {
        nodeExecutions: Array<{ nodeId: string; outputJson: Record<string, unknown> | null }>;
      };
      const c2Director = c2Body.nodeExecutions.find((n) => n.nodeId === 'c2_shot_director');
      const c2Shots = (c2Director?.outputJson?.shots as Array<{
        referenceAssetIds?: string[];
        promptDna: { compiledPrompt: string };
      }>) ?? [];
      expect(c2Shots.length).toBeGreaterThanOrEqual(4); // Supports > 3 shots!
      for (const s of c2Shots) {
        expect(findPromptJargonLeaks(s.promptDna.compiledPrompt), s.promptDna.compiledPrompt).toEqual([]);
        expect((s.referenceAssetIds ?? []).length).toBeGreaterThan(0); // Attached real Bible asset IDs!
      }

      // 5. Real C1 DAG run: 0 jargon leaks
      const c1RunRes = await app.request('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflowId: 'wf_c1_suviet_doc', executionMode: 'dry_run' }),
      });
      expect(c1RunRes.status).toBe(201);
      const c1Body = (await c1RunRes.json()) as {
        nodeExecutions: Array<{ nodeId: string; outputJson: Record<string, unknown> | null }>;
      };
      const c1Director = c1Body.nodeExecutions.find((n) => n.nodeId === 'c1_shot_director');
      const c1Shots = (c1Director?.outputJson?.shots as Array<{ promptDna: { compiledPrompt: string } }>) ?? [];
      expect(c1Shots.length).toBeGreaterThanOrEqual(4);
      for (const s of c1Shots) {
        expect(findPromptJargonLeaks(s.promptDna.compiledPrompt), s.promptDna.compiledPrompt).toEqual([]);
      }

      // 6. Real C3 DAG run with NON-COFFEE product -> ZERO Đắk Lắk / Robusta hardcoding, 0 jargon leaks!
      const c3Inst = await app.request('/api/cases/C3/instantiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'C3 Tai Nghe Studio X9',
          launchParams: {
            productName: 'Tai Nghe Chống Ồn Studio X9',
            hookCount: 3,
            ctaCount: 2,
            isCommercialAd: true,
          },
        }),
      });
      expect(c3Inst.status).toBe(201);
      const c3WfId = ((await c3Inst.json()) as { workflow: { id: string } }).workflow.id;

      const c3RunRes = await app.request('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflowId: c3WfId, executionMode: 'dry_run' }),
      });
      expect(c3RunRes.status).toBe(201);
      const c3Body = (await c3RunRes.json()) as {
        run: { status: string };
        nodeExecutions: Array<{ nodeId: string; outputJson: Record<string, unknown> | null }>;
      };
      expect(c3Body.run.status).toBe('completed');

      const c3Split = c3Body.nodeExecutions.find((n) => n.nodeId === 'c3_split')?.outputJson ?? {};
      const c3BodyPrompt = String(
        (c3Split.lockedProductBody as { promptDirective?: string } | undefined)?.promptDirective ?? '',
      );
      expect(findPromptJargonLeaks(c3BodyPrompt)).toEqual([]);
      expect(String(c3Split.scriptText ?? '')).toContain('Tai Nghe Chống Ồn Studio X9');
      expect(String(c3Split.scriptText ?? '')).not.toContain('Đắk Lắk');
      expect(String(c3Split.scriptText ?? '')).not.toContain('Robusta');

      const c3Matrix = c3Body.nodeExecutions.find((n) => n.nodeId === 'c3_matrix_assembler')?.outputJson ?? {};
      const c3SrtPath = String(c3Matrix.srtPath ?? '');
      expect(fs.existsSync(c3SrtPath)).toBe(true);
      const c3SrtContent = fs.readFileSync(c3SrtPath, 'utf-8');
      expect(c3SrtContent).toContain('Tai Nghe Chống Ồn Studio X9');
      expect(c3SrtContent).not.toContain('Đắk Lắk');
      expect(c3SrtContent).not.toContain('Robusta');

      // 7. Real C6 Beat-Sync DAG run: multi-hop `beatGrid` reaches `c6_shot_director`, 0 jargon leaks!
      const c6Inst = await app.request('/api/cases/C6/instantiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'C6 Trailer Beat-Sync',
          launchParams: { bpm: 128, durationSec: 16, shotCount: 4 },
        }),
      });
      expect(c6Inst.status).toBe(201);
      const c6WfId = ((await c6Inst.json()) as { workflow: { id: string } }).workflow.id;

      const c6RunRes = await app.request('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflowId: c6WfId, executionMode: 'dry_run' }),
      });
      expect(c6RunRes.status).toBe(201);
      const c6Body = (await c6RunRes.json()) as {
        nodeExecutions: Array<{ nodeId: string; outputJson: Record<string, unknown> | null }>;
      };
      const c6Director = c6Body.nodeExecutions.find((n) => n.nodeId === 'c6_shot_director');
      const c6Shots = (c6Director?.outputJson?.shots as Array<{ promptDna: { compiledPrompt: string } }>) ?? [];
      expect(c6Shots.length).toBeGreaterThanOrEqual(3);
      for (const s of c6Shots) {
        expect(findPromptJargonLeaks(s.promptDna.compiledPrompt), s.promptDna.compiledPrompt).toEqual([]);
      }

      // 8. Truly standalone workflow (`channelId/seriesId/episodeId` ALL null) auto-creates & attaches
      // a draft episode + real clean shots so `/bridge` NEVER 400s on "No shot attached"!
      const standaloneWfRes = await app.request('/api/workflows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Standalone C2 No Episode',
          caseId: 'C2',
          channelId: null,
          seriesId: null,
          episodeId: null,
          launchParams: { topic: 'Phim Ngắn Độc Lập Không Cần Tạo Tập Trước' },
          graph: JSON.parse(
            String(
              (
                db
                  .prepare('SELECT default_graph_json FROM case_blueprints WHERE id = ?')
                  .get('C2') as { default_graph_json: string }
              ).default_graph_json,
            ),
          ),
        }),
      });
      expect(standaloneWfRes.status).toBe(201);
      const standaloneWfId = ((await standaloneWfRes.json()) as { workflow: { id: string } }).workflow.id;

      const standaloneRunRes = await app.request('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: standaloneWfId,
          episodeId: null,
          executionMode: 'dry_run',
        }),
      });
      expect(standaloneRunRes.status).toBe(201);
      const standaloneBody = (await standaloneRunRes.json()) as {
        run: { id: string; episodeId: string | null; status: string };
      };
      expect(standaloneBody.run.status).toBe('paused_human');
      expect(standaloneBody.run.episodeId).toBeTruthy();

      const standaloneSampleRes = await app.request(
        `/api/bridge/runs/${standaloneBody.run.id}/generate-sample-take`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        },
      );
      expect(standaloneSampleRes.status).toBe(201);
    } finally {
      db.close();
    }
  });

  it('executes full "Phim Tình Cảm Drama Tổng Tài" E2E flow: plan -> commit -> PNG upload -> /bridge/queue (zero Saigon 2099 leak) -> PATCH shot -> Ep 2 next_episode', async () => {
    const { db, sseHub, app } = createIsolatedApp();
    const sseEvents: BridgeSseEvent[] = [];
    const unsub = sseHub.subscribeBridge((ev) => sseEvents.push(ev));

    try {
      // 1. Plan Episode 1 of CEO Drama
      const planRes = await app.request('/api/ai/autopilot/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'new_series',
          topic: 'Phim Tình Cảm Drama Tổng Tài',
          caseId: 'C2',
          aspectRatio: '9:16',
          durationSec: 45,
          shotCount: 5,
          mood: 'kịch tính, sang trọng, giàu cảm xúc',
          audioMode: 'voiceover_first',
        }),
      });
      expect(planRes.status).toBe(200);
      const plan = (await planRes.json()) as {
        channelName: string;
        seriesTitle: string;
        episodeTitle: string;
        episodeNumber: number;
        caseId: string;
        aspectRatio: string;
        audioMode: string;
        styleToken: string;
        lightingLock: string;
        negativePromptGlobal: string;
        hookText: string;
        thumbnailText: string;
        scriptText: string;
        cliffhangerHook: string;
        stateOutDraft: Record<string, unknown>;
        characters: Array<{
          tempKey: string;
          name: string;
          assetType: string;
          roleTag: string;
          promptToken: string;
          imagePrompt: string;
          wardrobeLock?: string;
        }>;
        shots: Array<Record<string, unknown>>;
        jargonLeaks: string[];
      };
      expect(plan.jargonLeaks).toEqual([]);
      expect(plan.characters.length).toBeGreaterThanOrEqual(2);
      expect(plan.shots).toHaveLength(5);

      // 2. Commit Episode 1 -> pauses at flow_bridge_handoff, preserves all 5 Autopilot shots!
      const commitRes = await app.request('/api/ai/autopilot/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'new_series',
          channelName: plan.channelName,
          seriesTitle: plan.seriesTitle,
          episodeTitle: plan.episodeTitle,
          episodeNumber: 1,
          caseId: 'C2',
          aspectRatio: '9:16',
          durationSec: 45,
          audioMode: 'voiceover_first',
          styleToken: plan.styleToken,
          lightingLock: plan.lightingLock,
          negativePromptGlobal: plan.negativePromptGlobal,
          hookText: plan.hookText,
          thumbnailText: plan.thumbnailText,
          scriptText: plan.scriptText,
          cliffhangerHook: plan.cliffhangerHook,
          stateOutDraft: plan.stateOutDraft,
          characters: plan.characters,
          shots: plan.shots,
          launchToFlow: true,
          executionMode: 'hybrid_flow_bridge',
        }),
      });
      expect(commitRes.status).toBe(201);
      const committed = (await commitRes.json()) as {
        runId: string | null;
        workflowId: string;
        channelId: string;
        seriesId: string;
        episodeId: string;
        bibleId: string;
        assetIdByTempKey: Record<string, string>;
        shots: Array<{ id: string; shotCode: string; promptDna: { compiledPrompt: string } }>;
        pausedForFlow: boolean;
      };
      expect(committed.runId).toBeTruthy();
      expect(committed.pausedForFlow).toBe(true);
      expect(committed.shots).toHaveLength(5);

      // 3. Upload a real PNG portrait for the lead CEO character + verify MIME guard blocks non-image
      const leadChar = plan.characters.find((c) => c.assetType === 'character') ?? plan.characters[0]!;
      const leadAssetId = committed.assetIdByTempKey[leadChar.tempKey]!;
      expect(leadAssetId).toBeTruthy();

      const badForm = new FormData();
      badForm.append('file', new File(['<svg><script>alert(1)</script></svg>'], 'xss.svg', { type: 'image/svg+xml' }));
      const badUploadRes = await app.request(`/api/bible/assets/${leadAssetId}/upload`, {
        method: 'POST',
        body: badForm,
      });
      expect(badUploadRes.status).toBe(400);

      const pngForm = new FormData();
      pngForm.append('file', new File([new Uint8Array(TINY_VALID_PNG)], 'ceo_portrait.png', { type: 'image/png' }));
      const uploadRes = await app.request(`/api/bible/assets/${leadAssetId}/upload`, {
        method: 'POST',
        body: pngForm,
      });
      expect(uploadRes.status).toBe(200);
      const uploadedAsset = ((await uploadRes.json()) as { asset: { id: string; previewUrl: string } }).asset;
      expect(uploadedAsset.previewUrl).toMatch(/^\/api\/artifacts\/.*\.png$/);

      // Confirm uploaded PNG serves HTTP 200 image/png
      const imgGet = await app.request(uploadedAsset.previewUrl);
      expect(imgGet.status).toBe(200);
      expect(imgGet.headers.get('content-type')).toBe('image/png');

      // 4. Inspect GET /api/bridge/queue: REAL CEO Drama shots + uploaded portrait FIRST in ingredients + ZERO Saigon 2099 leakage!
      const qRes = await app.request('/api/bridge/queue');
      expect(qRes.status).toBe(200);
      const qBody = (await qRes.json()) as {
        queue: Array<{
          runId: string;
          episodeId: string | null;
          ingredients?: Array<{ id: string; name: string; previewUrl: string }>;
          shots: Array<{
            id: string;
            shotCode: string;
            referenceAssetIds: string[];
            promptDna: { compiledPrompt: string };
          }>;
        }>;
      };
      const dramaItem = qBody.queue.find((q) => q.runId === committed.runId);
      expect(dramaItem).toBeDefined();
      expect(dramaItem!.shots).toHaveLength(5);
      for (const s of dramaItem!.shots) {
        expect(findPromptJargonLeaks(s.promptDna.compiledPrompt)).toEqual([]);
        expect(s.promptDna.compiledPrompt.toLowerCase()).not.toContain('saigon 2099');
        expect(s.shotCode).not.toContain('E02-S01');
      }

      const ingredients = dramaItem!.ingredients ?? [];
      expect(ingredients.length).toBeGreaterThanOrEqual(plan.characters.length);
      expect(ingredients[0]!.id).toBe(leadAssetId); // Uploaded character portrait sorted FIRST!
      expect(ingredients[0]!.previewUrl).toBe(uploadedAsset.previewUrl);
      expect(ingredients.some((i) => i.id === 'asset_linh_char')).toBe(false); // Zero Saigon 2099 leakage!

      // 5. Edit a shot via PATCH /api/bridge/shots/:shotId (auto-sanitizes prompt & emits SSE!)
      const firstShotId = dramaItem!.shots[0]!.id;
      const patchRes = await app.request(`/api/bridge/shots/${firstShotId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          compiledPrompt:
            'Vertical 9:16 dramatic close-up, dolly_in across executive boardroom glass as rain streaks outside (voiceover_first TTS track)..',
          cameraMovement: 'orbit_slow',
          durationSec: 7,
          operationMode: 'ingredients_to_video',
        }),
      });
      expect(patchRes.status).toBe(200);
      const patchedShot = ((await patchRes.json()) as {
        shot: {
          id: string;
          cameraMovement: string;
          durationSec: number;
          promptDna: { compiledPrompt: string };
        };
      }).shot;
      expect(patchedShot.cameraMovement).toBe('orbit_slow');
      expect(patchedShot.durationSec).toBe(7);
      expect(findPromptJargonLeaks(patchedShot.promptDna.compiledPrompt)).toEqual([]);
      expect(patchedShot.promptDna.compiledPrompt).toContain('slow dolly-in');

      // Confirm SSE emitted queue_updated for upload & shot edit
      expect(
        sseEvents.some((e) => e.type === 'queue_updated' && e.payload?.source === 'bible_asset_uploaded'),
      ).toBe(true);
      expect(
        sseEvents.some((e) => e.type === 'queue_updated' && e.payload?.source === 'shot_updated'),
      ).toBe(true);

      // 6. Plan Episode 2 (`mode: 'next_episode'`) -> inherits State[1] & reuses CEO Drama Visual Bible assets!
      const ep2PlanRes = await app.request('/api/ai/autopilot/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'next_episode',
          topic: 'Tập 2: Bí mật chiếc nhẫn bạc bị hé lộ trước hội đồng cổ đông',
          caseId: 'C2',
          aspectRatio: '9:16',
          durationSec: 45,
          shotCount: 5,
          existingSeriesId: committed.seriesId,
          existingChannelId: committed.channelId,
        }),
      });
      expect(ep2PlanRes.status).toBe(200);
      const ep2Plan = (await ep2PlanRes.json()) as {
        episodeNumber: number;
        stateIn?: { episodeNumber: number; cliffhangerHook: string };
        characters: Array<{ existingAssetId?: string; name: string }>;
        jargonLeaks: string[];
      };
      expect(ep2Plan.episodeNumber).toBe(2);
      expect(ep2Plan.stateIn?.episodeNumber).toBe(1);
      expect(ep2Plan.characters.some((c) => c.existingAssetId === leadAssetId)).toBe(true);
      expect(ep2Plan.jargonLeaks).toEqual([]);
    } finally {
      unsub();
      db.close();
    }
  });

  it('supports full CRUD for Bibles, Assets, Channels, Series, Episodes, Shots, Distribution and enforces permanent clear-demo across DB/app reopen', async () => {
    const { dir, dbPath, db, app } = createIsolatedApp();
    let userChannelId = '';

    try {
      // 0. Default settings align to hybrid_flow_bridge & demoCleared=false
      const initialSettings = (await (await app.request('/api/settings')).json()) as {
        defaultExecutionMode: string;
        demoCleared?: boolean;
      };
      expect(initialSettings.defaultExecutionMode).toBe('hybrid_flow_bridge');
      expect(initialSettings.demoCleared).toBe(false);

      // 1. Channel + Series + Episode + Shot CRUD
      const chCreate = await app.request('/api/channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Kênh Phim Riêng Của Tôi',
          niche: 'drama',
          defaultCaseId: 'C2',
        }),
      });
      expect(chCreate.status).toBe(201);
      userChannelId = ((await chCreate.json()) as { channel: { id: string } }).channel.id;

      const chPatch = await app.request(`/api/channels/${userChannelId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Kênh Phim Độc Lập 2026', weeklyCadenceTarget: 5 }),
      });
      expect(chPatch.status).toBe(200);
      expect(((await chPatch.json()) as { channel: { name: string } }).channel.name).toBe(
        'Kênh Phim Độc Lập 2026',
      );

      // 2. Visual Bible Create -> Asset Create -> PATCH via BOTH `/api/bible/assets/:id` AND `/api/bibles/assets/:id` -> Delete Bible
      const bibleCreate = await app.request('/api/bibles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId: userChannelId,
          name: 'Visual Bible Riêng',
          styleToken: '35mm warm indie cinema',
        }),
      });
      expect(bibleCreate.status).toBe(201);
      const bibleId = ((await bibleCreate.json()) as { bible: { id: string } }).bible.id;

      const assetCreate = await app.request(`/api/bibles/${bibleId}/assets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assetType: 'character',
          name: 'Nam Chính',
          roleTag: 'LEAD',
          promptToken: 'Vietnamese actor in linen blazer',
        }),
      });
      expect(assetCreate.status).toBe(201);
      const assetId = ((await assetCreate.json()) as { asset: { id: string } }).asset.id;

      const assetPatchAlias = await app.request(`/api/bible/assets/${assetId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Nam Chính — Đã Sửa', wardrobeLock: 'Vest xanh navy' }),
      });
      expect(assetPatchAlias.status).toBe(200);
      const patchedAsset = ((await assetPatchAlias.json()) as {
        asset: { name: string; lockMetadata: { wardrobeLock?: string } };
      }).asset;
      expect(patchedAsset.name).toBe('Nam Chính — Đã Sửa');
      expect(patchedAsset.lockMetadata.wardrobeLock).toBe('Vest xanh navy');

      const bibleDel = await app.request(`/api/bibles/${bibleId}`, { method: 'DELETE' });
      expect(bibleDel.status).toBe(200);

      // 3. Series + Episode + Episode Shots + Distribution CRUD
      const seriesCreate = await app.request('/api/series', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelId: userChannelId, title: 'Mùa 1 Test', defaultCaseId: 'C2' }),
      });
      expect(seriesCreate.status).toBe(201);
      const seriesId = ((await seriesCreate.json()) as { series: { id: string } }).series.id;

      const seriesPatch = await app.request(`/api/series/${seriesId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Mùa 1 Đã Đổi Tên', aspectRatio: '16:9' }),
      });
      expect(seriesPatch.status).toBe(200);
      expect(((await seriesPatch.json()) as { series: { aspectRatio: string } }).series.aspectRatio).toBe('16:9');

      const epCreate = await app.request('/api/episodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seriesId, title: 'Tập 1 Test CRUD' }),
      });
      expect(epCreate.status).toBe(201);
      const epId = ((await epCreate.json()) as { episode: { id: string } }).episode.id;

      const shotCreate = await app.request(`/api/episodes/${epId}/shots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shotCode: 'CUSTOM-SH01',
          compiledPrompt: 'Widescreen 16:9 frame, slow dolly-in on coffee shop rain window.',
          durationSec: 5,
        }),
      });
      expect(shotCreate.status).toBe(201);
      const shotId = ((await shotCreate.json()) as { shot: { id: string } }).shot.id;

      const shotListRes = await app.request(`/api/episodes/${epId}/shots`);
      expect(shotListRes.status).toBe(200);
      expect(((await shotListRes.json()) as { shots: unknown[] }).shots).toHaveLength(1);

      const shotDel = await app.request(`/api/bridge/shots/${shotId}`, { method: 'DELETE' });
      expect(shotDel.status).toBe(200);

      // Distribution job create + delete
      const distCreate = await app.request('/api/distribution', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          episodeId: epId,
          channelId: userChannelId,
          platform: 'youtube_shorts',
          title: 'Test Delete Job',
          thumbnailText: 'TEST JOB',
        }),
      });
      expect(distCreate.status).toBe(201);
      const distId = ((await distCreate.json()) as { job: { id: string } }).job.id;

      const distDel = await app.request(`/api/distribution/${distId}`, { method: 'DELETE' });
      expect(distDel.status).toBe(200);
      const distListAfter = (await (await app.request('/api/distribution')).json()) as {
        jobs: Array<{ id: string }>;
      };
      expect(distListAfter.jobs.some((j) => j.id === distId)).toBe(false);

      // Episode & Series delete
      expect((await app.request(`/api/episodes/${epId}`, { method: 'DELETE' })).status).toBe(200);
      expect((await app.request(`/api/series/${seriesId}`, { method: 'DELETE' })).status).toBe(200);

      // 4. Clear-Demo Security Guard + Preserves User Projects & API Keys
      await app.request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ geminiApiKey: 'AIzaSyKeepMyKeyAcrossClearDemo123456' }),
      });

      const crossSiteClear = await app.request('/api/settings/clear-demo', {
        method: 'POST',
        headers: { 'Sec-Fetch-Site': 'cross-site' },
      });
      expect(crossSiteClear.status).toBe(403);

      const clearRes = await app.request('/api/settings/clear-demo', {
        method: 'POST',
        headers: { Origin: 'http://127.0.0.1:5173', 'Sec-Fetch-Site': 'same-origin' },
      });
      expect(clearRes.status).toBe(200);
      const clearBody = (await clearRes.json()) as {
        ok: boolean;
        demoCleared: boolean;
        deletedChannels: number;
        deletedWorkflows: number;
        remainingChannels: number;
      };
      expect(clearBody.ok).toBe(true);
      expect(clearBody.demoCleared).toBe(true);
      expect(clearBody.deletedChannels).toBe(2);
      expect(clearBody.deletedWorkflows).toBe(3);
      expect(clearBody.remainingChannels).toBe(1);

      // User channel + API key preserved; demo channels gone!
      const chTreeAfterClear = (await (await app.request('/api/channels')).json()) as {
        channels: Array<{ id: string }>;
      };
      expect(chTreeAfterClear.channels.map((c) => c.id)).toEqual([userChannelId]);

      const settingsAfterClear = (await (await app.request('/api/settings')).json()) as {
        geminiApiConfigured: boolean;
        demoCleared: boolean;
      };
      expect(settingsAfterClear.geminiApiConfigured).toBe(true);
      expect(settingsAfterClear.demoCleared).toBe(true);

      // Delete the remaining user channel -> 0 channels left!
      expect((await app.request(`/api/channels/${userChannelId}`, { method: 'DELETE' })).status).toBe(200);
    } finally {
      db.close();
    }

    // 5. Reopen SQLite DB + createApp({ autoSeed: true }): Demo data MUST NOT resurrect!
    const reopenedDb = openDatabase(dbPath);
    try {
      const restartedApp = createApp({
        db: reopenedDb,
        dataDir: dir,
        sseHub: new RunSseHub(),
        autoSeed: true,
      });

      const chAfterReopen = (await (await restartedApp.request('/api/channels')).json()) as {
        channels: Array<{ id: string }>;
      };
      expect(chAfterReopen.channels).toHaveLength(0); // Zero resurrection!

      const settingsAfterReopen = (await (await restartedApp.request('/api/settings')).json()) as {
        demoCleared: boolean;
        geminiApiConfigured: boolean;
      };
      expect(settingsAfterReopen.demoCleared).toBe(true);
      expect(settingsAfterReopen.geminiApiConfigured).toBe(true);

      // 6. Explicit `/api/settings/reset-seed` restores demo cleanly & resets demoCleared=false!
      const resetRes = await restartedApp.request('/api/settings/reset-seed', { method: 'POST' });
      expect(resetRes.status).toBe(200);
      const resetBody = (await resetRes.json()) as { ok: boolean; demoCleared: boolean };
      expect(resetBody.ok).toBe(true);
      expect(resetBody.demoCleared).toBe(false);

      const chAfterReset = (await (await restartedApp.request('/api/channels')).json()) as {
        channels: Array<{ id: string }>;
      };
      expect(chAfterReset.channels.map((c) => c.id).sort()).toEqual(['ch_saigon_2099', 'ch_su_viet']);
    } finally {
      reopenedDb.close();
    }
  });
});
