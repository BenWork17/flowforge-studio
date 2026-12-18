import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index';
import { openDatabase } from '../server/db/client';
import { initializeSchema } from '../server/db/schema';
import { RunSseHub } from '../server/engine/sse-hub';
import {
  chunkVietnameseTextForTts,
  parseVietnameseDialogueSegments,
} from '../server/services/free-vietnamese-tts';
import { probeMedia } from '../server/services/ffmpeg-service';
import type {
  AutopilotCommitResponse,
  AutopilotPlanResponse,
  GenerateFreeVietnameseVoResponse,
} from '../shared/index';

const FULL_FOUR_ACT_SCRIPT = `[Hồi 1: Con Điểm 0 Định Mệnh]
[Người kể]: Chiều thứ Năm nắng vàng rực rỡ trên xóm nhỏ yên bình, nhưng trên đầu cậu bé Nam dường như đang có cả một đám mây đen kéo tới.
[Bé Nam]: Chết rồi, chết thật rồi! Bài kiểm tra Toán lại bị điểm 0 tròn trĩnh, mẹ mà biết chắc cắt luôn tiền ăn vặt cả tháng mất!
[Người kể]: Nam đẩy phăng cánh cửa phòng ngủ áp mái khiến chú chó mập Mochi đang ngủ trưa trên chiếu tatami giật mình bật tung lên không trung.
[Mochi]: Á á! Cậu chủ ơi, có động đất hay đĩa bay tới xâm chiếm Trái Đất thế? Sao mặt cậu trắng bệch như tờ giấy vậy?
[Bé Nam]: Còn đáng sợ hơn cả đĩa bay nữa Mochi ơi! Ngày mai cô giáo kiểm tra lại cả chương Toán mà tớ quên sạch công thức rồi!

[Hồi 2: Bảo Bối Lò Nướng Bánh Mì Ghi Nhớ]
[Mochi]: Chuyện nhỏ như con thỏ! Để Mochi lấy bảo bối xịn nhất trong chiếc túi thần kỳ màu xanh ra cứu nguy cho cậu chủ nhé!
[Người kể]: Mochi mỉm cười tự hào, rút từ chiếc túi xanh trước ngực ra một chiếc lò nướng mini màu vàng pastel lấp lánh ánh sao.
[Mochi]: Tèn ten! Lò Nướng Bánh Mì Ghi Nhớ! Chỉ cần ép lát bánh mì nóng hổi lên trang vở là mọi chữ số sẽ in hệt vào mặt bánh.
[Người kể]: Đôi bàn chân nhỏ nhắn của Mochi nhẹ nhàng ấn lát bánh mì vàng ươm xuống trang vở Toán; tức thì những công thức phát sáng rực rỡ nhảy lên mặt bánh.
[Bé Nam]: Ôi trời ơi, thơm lừng mùi bơ sữa mà lại hiện rõ từng phép tính! Ăn một miếng là nhớ như in luôn thật hả Mochi?
[Mochi]: Chuẩn không cần chỉnh! Nhưng nghe kỹ nhé: cậu chỉ được ép đúng vở Toán thôi, tuyệt đối đừng ăn bừa thứ khác đấy!

[Hồi 3: Rắc Rối Siêu Nhân Trong Giờ Kiểm Tra]
[Người kể]: Nghe lời dặn xong xuôi, Nam hào hứng ăn ba lát bánh mì ghi nhớ rồi tiện tay vớ luôn cuốn truyện tranh Siêu Nhân Vũ Trụ ép thêm một lát nữa.
[Mochi]: Khoan đã Nam ơi, đó là truyện tranh siêu nhân chứ đâu phải sách Toán! Cậu mà ăn miếng đó là mai gặp chuyện lớn đấy!
[Người kể]: Sáng hôm sau tại lớp học ngập nắng, Nam cầm bút viết công thức Toán nhanh như chớp khiến cả lớp tròn xoe mắt kinh ngạc.
[Bé Nam]: Haha, mấy bài phân số này dễ ợt! Cứ đà này điểm mười nằm gọn trong lòng bàn tay mình rồi!
[Người kể]: Đúng lúc chạm tới câu cuối cùng, lát bánh mì truyện tranh phát tác: Nam đứng bật dậy trên ghế tạo dáng Siêu Nhân Vũ Trụ khiến cả lớp cười nghiêng ngả.
[Mochi]: Trời đất ơi, ngoài hành lang tớ còn nghe tiếng cậu hô chưởng siêu nhân! Cậu chủ hậu đậu hết thuốc chữa!

[Hồi 4: Chiếc Chuông Tím Lúc Hoàng Hôn]
[Người kể]: May mắn bài kiểm tra vẫn đạt chín điểm đỏ rực, chiều đó Nam cười tít mắt ăn mừng bánh rán cùng Mochi trên chiếu tatami.
[Người kể]: Khi hoàng hôn nhuộm tím khung cửa sổ áp mái, chiếc chuông vàng trên cổ Mochi chợt lóe ánh tím hướng về một bóng tai mèo máy bí ẩn dưới con hẻm nhỏ.`;

describe('Long-Form Full-Episode Script Engine & Free Multi-Character Vietnamese TTS', () => {
  let tmpDir: string;
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowforge-longform-'));
    db = openDatabase(path.join(tmpDir, 'flowforge.sqlite'));
    initializeSchema(db);
    const sseHub = new RunSseHub();
    app = createApp({ db, dataDir: tmpDir, sseHub, autoSeed: false });
  });

  afterAll(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('parses Vietnamese multi-character dialogue tags and chunks long sentences cleanly', () => {
    const segments = parseVietnameseDialogueSegments(
      '[Mochi]: Xin chào cậu chủ!\n[Bé Nam]: Cứu tớ với!\n[Tổng tài]: Ký bản hợp đồng này ngay.\nChiều thu nắng dịu.',
      'narrator',
      true,
    );
    expect(segments.map((s) => s.voiceProfile)).toEqual([
      'mascot_mochi',
      'boy_nam',
      'deep_male',
      'narrator',
    ]);

    const longSentence =
      'Một buổi chiều thứ Năm nắng vàng rực rỡ trải dài trên những mái ngói đỏ của xóm nhỏ yên bình, cậu bé Nam ôm tờ giấy kiểm tra Toán nhàu nát chậm rãi lê từng bước nặng nề về tới đầu ngõ, trong lòng lo sốt vó không biết phải nói sao với mẹ tối nay.';
    const chunks = chunkVietnameseTextForTts(longSentence, 120);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(120);
    }
  });

  it('splits a 4-Act Vietnamese script into 18 shots (>8 cap lifted) with zero jargon leaks and commits all shots cleanly', async () => {
    const splitRes = await app.request('/api/ai/autopilot/split-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scriptText: FULL_FOUR_ACT_SCRIPT,
        seriesTitle: 'Mochi — Chú Chó Chuông Thần Kỳ',
        episodeTitle: 'Tập 1: Chiếc Bánh Mì Ghi Nhớ (Bản Đầy Đủ)',
        episodeNumber: 1,
        caseId: 'C2',
        aspectRatio: '16:9',
        stylePreset: 'anime_2d_doraemon',
        wordsPerMinute: 145,
        maxShots: 18,
      }),
    });
    expect(splitRes.status).toBe(200);
    const plan = (await splitRes.json()) as AutopilotPlanResponse;

    expect(plan.shots.length).toBe(18);
    expect(plan.jargonLeaks).toEqual([]);
    expect(plan.shots.some((s) => s.vietnameseNarration.includes('[Mochi]:'))).toBe(true);
    expect(plan.shots.some((s) => s.vietnameseNarration.includes('[Bé Nam]:'))).toBe(true);
    // Clean viewer subtitles strip square brackets
    for (const s of plan.shots) {
      expect(s.subtitleText).not.toMatch(/^\[[^\]]+\]:/);
      expect(s.durationSec).toBeGreaterThanOrEqual(3.5);
      expect(s.durationSec).toBeLessThanOrEqual(16);
    }

    const totalDur = Math.round(plan.shots.reduce((acc, s) => acc + s.durationSec, 0));
    expect(totalDur).toBeGreaterThan(100);

    // Commit ALL 18 shots into SQLite (> old 8-shot cap)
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
        aspectRatio: '16:9',
        durationSec: totalDur,
        audioMode: 'voiceover_first',
        styleToken: plan.styleToken,
        lightingLock: plan.lightingLock,
        negativePromptGlobal: plan.negativePromptGlobal,
        hookText: plan.hookText,
        thumbnailText: plan.thumbnailText,
        scriptText: plan.scriptText,
        cliffhangerHook: plan.cliffhangerHook,
        characters: plan.characters,
        shots: plan.shots,
        launchToFlow: false,
      }),
    });
    expect(commitRes.status).toBe(201);
    const committed = (await commitRes.json()) as AutopilotCommitResponse;
    expect(committed.shots.length).toBe(18);
  });

  it('generates free Vietnamese voiceover ($0), writes valid WAV, persists timings, and syncs shot durations', async () => {
    // Create compact 3-shot episode with mixed speakers
    const commitRes = await app.request('/api/ai/autopilot/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'new_series',
        channelName: 'Test VO Channel',
        seriesTitle: 'Test VO Series',
        episodeTitle: 'Tập 1: Test Free TTS Sync',
        episodeNumber: 1,
        caseId: 'C2',
        aspectRatio: '16:9',
        durationSec: 20,
        audioMode: 'voiceover_first',
        styleToken: 'Classic 2D anime',
        lightingLock: 'Warm afternoon light',
        characters: [],
        shots: [
          {
            shotCode: 'E01-SH01',
            title: 'Cảnh 1',
            vietnameseNarration: '[Người kể]: Chiều nắng đẹp trên xóm nhỏ yên bình.',
            subtitleText: 'Chiều nắng đẹp trên xóm nhỏ yên bình.',
            subject: 'Peaceful anime village',
            action: 'Gentle clouds drift over rooftops',
            environment: 'Suburban town',
            cameraMovement: 'dolly_in',
            lighting: 'Warm sunlight',
            flowMode: 'text_to_video',
            durationSec: 4,
            audioMode: 'voiceover_first',
            referenceTempKeys: [],
            compiledPrompt: 'Wide 16:9 2D anime scene of peaceful village rooftops under warm sunlight.',
          },
          {
            shotCode: 'E01-SH02',
            title: 'Cảnh 2',
            vietnameseNarration: '[Mochi]: Tèn ten! Lò nướng bánh mì ghi nhớ thần kỳ đây rồi!',
            subtitleText: 'Mochi: Tèn ten! Lò nướng bánh mì ghi nhớ thần kỳ đây rồi!',
            subject: 'Puppy Mochi holding pastel toaster',
            action: 'Holds glowing toaster happily',
            environment: 'Tatami room',
            cameraMovement: 'zoom_in',
            lighting: 'Golden sparkle glow',
            flowMode: 'text_to_video',
            durationSec: 4,
            audioMode: 'voiceover_first',
            referenceTempKeys: [],
            compiledPrompt: 'Close-up 2D anime shot of cute puppy holding a glowing pastel toaster.',
          },
          {
            shotCode: 'E01-SH03',
            title: 'Cảnh 3',
            vietnameseNarration: '[Bé Nam]: Tuyệt quá đi mất Mochi ơi, tớ sẽ đạt điểm cao ngày mai!',
            subtitleText: 'Bé Nam: Tuyệt quá đi mất Mochi ơi, tớ sẽ đạt điểm cao ngày mai!',
            subject: 'Boy Nam cheering happily',
            action: 'Raises fist cheerfully',
            environment: 'Tatami room',
            cameraMovement: 'dolly_out',
            lighting: 'Warm afternoon rays',
            flowMode: 'text_to_video',
            durationSec: 4,
            audioMode: 'voiceover_first',
            referenceTempKeys: [],
            compiledPrompt: 'Medium 2D anime shot of cheerful boy raising his fist happily in tatami room.',
          },
        ],
        launchToFlow: false,
      }),
    });
    expect(commitRes.status).toBe(201);
    const committed = (await commitRes.json()) as AutopilotCommitResponse;

    const voRes = await app.request(
      `/api/episodes/${encodeURIComponent(committed.episodeId)}/voiceover/generate-free`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          defaultVoiceProfile: 'narrator',
          multiCharacterAutoDetect: true,
          syncShotDurations: true,
          pauseBetweenShotsSec: 0.35,
          allowOfflineFallback: true,
        }),
      },
    );
    expect(voRes.status).toBe(200);
    const voData = (await voRes.json()) as GenerateFreeVietnameseVoResponse;
    expect(voData.ok).toBe(true);
    expect(voData.estimatedCostUsd).toBe(0);
    expect(voData.shotCount).toBe(3);
    expect(voData.timings.map((t) => t.voiceProfile)).toEqual([
      'narrator',
      'mascot_mochi',
      'boy_nam',
    ]);
    expect(fs.existsSync(voData.voiceoverPath)).toBe(true);

    const probed = await probeMedia(voData.voiceoverPath);
    expect(probed.hasAudio).toBe(true);
    expect(probed.durationSec).toBeGreaterThan(5);

    // Verify SQLite shots.duration_sec synced and timings stored on episode
    const shotRows = db
      .prepare('SELECT id, duration_sec FROM shots WHERE episode_id = ? ORDER BY shot_index ASC')
      .all(committed.episodeId) as Array<{ id: string; duration_sec: number }>;
    expect(shotRows.length).toBe(3);
    for (let i = 0; i < shotRows.length; i++) {
      expect(shotRows[i]!.duration_sec).toBeCloseTo(voData.timings[i]!.syncedShotDurationSec, 1);
    }

    const epRow = db
      .prepare('SELECT voiceover_path, voiceover_config_json FROM episodes WHERE id = ?')
      .get(committed.episodeId) as { voiceover_path: string; voiceover_config_json: string };
    expect(epRow.voiceover_path).toBe(voData.voiceoverPath);
    const parsedCfg = JSON.parse(epRow.voiceover_config_json) as {
      source: string;
      timings: Array<{ shotId: string }>;
    };
    expect(parsedCfg.source).toBe('free_vi_tts');
    expect(parsedCfg.timings.length).toBe(3);
  }, 30_000);
});
