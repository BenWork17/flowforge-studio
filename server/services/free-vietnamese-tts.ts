import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import type {
  FreeVietnameseVoiceProfile,
  GenerateFreeVietnameseVoRequest,
  GenerateFreeVietnameseVoResponse,
  ShotVoiceoverTiming,
} from '@shared/index';
import { resolveDataPaths } from '../db/client';
import { probeMedia, sanitizeSlug, toArtifactUrl } from './ffmpeg-service';

const execFileAsync = promisify(execFile);

export interface ParsedSpeakerSegment {
  speaker: string;
  voiceProfile: FreeVietnameseVoiceProfile;
  text: string;
}

const VOICE_SCULPT_FILTERS: Record<FreeVietnameseVoiceProfile, string> = {
  // Warm, clear Vietnamese narrator
  narrator: 'aresample=44100,atempo=1.04,equalizer=f=240:width_type=o:width=1.5:g=1.5',
  // Playful cute anime mascot/dog companion (slightly higher & bouncy, tempo compensated)
  mascot_mochi: 'aresample=44100,asetrate=44100*1.16,aresample=44100,atempo=0.92,equalizer=f=1800:width_type=o:width=1.5:g=2',
  // Energetic lively 10-year-old boy voice
  boy_nam: 'aresample=44100,asetrate=44100*1.23,aresample=44100,atempo=0.89,equalizer=f=2400:width_type=o:width=1.5:g=2',
  // Deeper dramatic male voice (CEO / villain / documentary)
  deep_male: 'aresample=44100,asetrate=44100*0.87,aresample=44100,atempo=1.12,equalizer=f=160:width_type=o:width=1.5:g=3',
};

export function inferVoiceProfileFromSpeaker(
  rawSpeaker: string,
  fallback: FreeVietnameseVoiceProfile,
): FreeVietnameseVoiceProfile {
  const s = rawSpeaker.trim().toLowerCase();
  if (!s) return fallback;
  if (/(mochi|chó|cún|mèo|robot|mascot|dora|chuông)/i.test(s)) return 'mascot_mochi';
  if (/(bé nam|nam|cậu bé|bé |nhóc|học sinh|nobita|trẻ)/i.test(s)) return 'boy_nam';
  if (/(tổng tài|giám đốc|thầy|bố|cha|ông|phản diện|đại tướng|vua)/i.test(s)) return 'deep_male';
  if (/(người kể|narrator|dẫn chuyện|thuyết minh|cô giáo|mẹ)/i.test(s)) return 'narrator';
  return fallback;
}

/**
 * Parses inline speaker prefixes such as `[Mochi]: ...`, `Bé Nam: ...`, `[Người kể]: ...`
 * into clean speakable segments so multi-character Vietnamese dialogue gets distinct tones.
 */
export function parseVietnameseDialogueSegments(
  rawText: string,
  defaultProfile: FreeVietnameseVoiceProfile,
  multiCharacterAutoDetect: boolean,
): ParsedSpeakerSegment[] {
  const cleaned = rawText.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  if (!multiCharacterAutoDetect) {
    return [
      {
        speaker: 'Người kể',
        voiceProfile: defaultProfile,
        text: cleaned.replace(/^\[?[^\]\n:]{1,28}\]?:\s*/gm, '').trim(),
      },
    ];
  }

  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const segments: ParsedSpeakerSegment[] = [];

  for (const line of lines) {
    const bracketMatch = line.match(/^\[([^\]]{1,30})\]\s*[:\-–]\s*(.+)$/);
    const colonMatch = !bracketMatch ? line.match(/^([A-ZÀ-Ỹ][\p{L}\s]{1,24})\s*:\s*(.+)$/u) : null;
    const m = bracketMatch ?? colonMatch;
    if (m) {
      const speaker = m[1]!.trim();
      const spoken = m[2]!.trim().replace(/^["“]|["”]$/g, '');
      if (spoken) {
        segments.push({
          speaker,
          voiceProfile: inferVoiceProfileFromSpeaker(speaker, defaultProfile),
          text: spoken,
        });
      }
    } else {
      const spoken = line.replace(/^[-•*]\s*/, '').trim();
      if (spoken) {
        segments.push({
          speaker: 'Người kể',
          voiceProfile: defaultProfile,
          text: spoken,
        });
      }
    }
  }

  return segments.length > 0
    ? segments
    : [{ speaker: 'Người kể', voiceProfile: defaultProfile, text: cleaned }];
}

/**
 * Splits a Vietnamese sentence cleanly into <=175 char chunks for free neural TTS HTTP endpoints.
 */
export function chunkVietnameseTextForTts(text: string, maxChars = 175): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const clauses = normalized
    .split(/(?<=[.!?…;,:])\s+/)
    .map((c) => c.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let buf = '';

  for (const clause of clauses) {
    if (!buf) {
      if (clause.length <= maxChars) {
        buf = clause;
      } else {
        // Hard wrap by word boundary
        const words = clause.split(' ');
        let wbuf = '';
        for (const w of words) {
          if ((wbuf + ' ' + w).trim().length > maxChars && wbuf) {
            chunks.push(wbuf.trim());
            wbuf = w;
          } else {
            wbuf = (wbuf + ' ' + w).trim();
          }
        }
        if (wbuf) buf = wbuf;
      }
    } else if ((buf + ' ' + clause).length <= maxChars) {
      buf = `${buf} ${clause}`;
    } else {
      chunks.push(buf.trim());
      buf = clause;
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks;
}

async function fetchGoogleTranslateViMp3(chunkText: string): Promise<Buffer> {
  const encoded = encodeURIComponent(chunkText);
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=vi&client=tw-ob&q=${encoded}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Referer: 'https://translate.google.com/',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength < 256) {
      throw new Error(`Audio response too small (${buf.byteLength} bytes)`);
    }
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

async function synthesizeSegmentToWav(
  seg: ParsedSpeakerSegment,
  outWavPath: string,
  tmpWorkDir: string,
  prefix: string,
  allowOfflineFallback: boolean,
): Promise<{ provider: 'google_translate_vi_ffmpeg' | 'offline_fallback' }> {
  fs.mkdirSync(path.dirname(outWavPath), { recursive: true });
  fs.mkdirSync(tmpWorkDir, { recursive: true });
  const chunks = chunkVietnameseTextForTts(seg.text, 170);
  if (chunks.length === 0) {
    throw new Error('Empty narration segment');
  }

  const chunkMp3Paths: string[] = [];
  let usedOffline = false;

  try {
    for (let i = 0; i < chunks.length; i++) {
      const mp3Buf = await fetchGoogleTranslateViMp3(chunks[i]!);
      const mp3Path = path.join(tmpWorkDir, `${prefix}_c${i}.mp3`);
      fs.writeFileSync(mp3Path, mp3Buf);
      chunkMp3Paths.push(mp3Path);
    }
  } catch (err) {
    if (!allowOfflineFallback) {
      throw new Error(
        `Không thể kết nối dịch vụ TTS tiếng Việt miễn phí (${err instanceof Error ? err.message : String(err)}).`,
      );
    }
    usedOffline = true;
  }

  if (usedOffline) {
    const wordCount = Math.max(4, seg.text.split(/\s+/).filter(Boolean).length);
    const estSec = Math.max(2.0, Math.min(14, (wordCount / 145) * 60));
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        `anullsrc=r=44100:cl=stereo:d=${estSec.toFixed(3)}`,
        '-c:a',
        'pcm_s16le',
        outWavPath,
      ],
      { windowsHide: true, timeout: 30_000 },
    );
    return { provider: 'offline_fallback' };
  }

  const rawJoinedMp3 = path.join(tmpWorkDir, `${prefix}_joined.mp3`);
  if (chunkMp3Paths.length === 1) {
    fs.copyFileSync(chunkMp3Paths[0]!, rawJoinedMp3);
  } else {
    const listTxt = path.join(tmpWorkDir, `${prefix}_list.txt`);
    const lines = chunkMp3Paths.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
    fs.writeFileSync(listTxt, lines.join('\n'), 'utf-8');
    await execFileAsync(
      'ffmpeg',
      ['-y', '-f', 'concat', '-safe', '0', '-i', listTxt, '-c', 'copy', rawJoinedMp3],
      { windowsHide: true, timeout: 45_000 },
    );
  }

  const filter = VOICE_SCULPT_FILTERS[seg.voiceProfile] ?? VOICE_SCULPT_FILTERS.narrator;
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-i',
      rawJoinedMp3,
      '-af',
      `${filter},aformat=sample_fmts=s16:sample_rates=44100:channel_layouts=stereo`,
      '-c:a',
      'pcm_s16le',
      outWavPath,
    ],
    { windowsHide: true, timeout: 45_000 },
  );

  return { provider: 'google_translate_vi_ffmpeg' };
}

async function concatWavFilesWithGaps(
  wavEntries: Array<{ wavPath: string; gapAfterSec: number }>,
  outWavPath: string,
  tmpWorkDir: string,
): Promise<void> {
  const inputs: string[] = [];
  const filterParts: string[] = [];
  const concatLabels: string[] = [];
  let inputIdx = 0;

  for (let i = 0; i < wavEntries.length; i++) {
    const entry = wavEntries[i]!;
    inputs.push('-i', entry.wavPath);
    filterParts.push(
      `[${inputIdx}:a]aformat=sample_fmts=s16:sample_rates=44100:channel_layouts=stereo[v${i}]`,
    );
    concatLabels.push(`[v${i}]`);
    inputIdx += 1;

    if (entry.gapAfterSec > 0.02 && i < wavEntries.length - 1) {
      const gapPath = path.join(tmpWorkDir, `gap_${i}.wav`);
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'lavfi',
          '-i',
          `anullsrc=r=44100:cl=stereo:d=${entry.gapAfterSec.toFixed(3)}`,
          '-c:a',
          'pcm_s16le',
          gapPath,
        ],
        { windowsHide: true, timeout: 20_000 },
      );
      inputs.push('-i', gapPath);
      filterParts.push(
        `[${inputIdx}:a]aformat=sample_fmts=s16:sample_rates=44100:channel_layouts=stereo[g${i}]`,
      );
      concatLabels.push(`[g${i}]`);
      inputIdx += 1;
    }
  }

  const filterComplex = `${filterParts.join(';')};${concatLabels.join('')}concat=n=${concatLabels.length}:v=0:a=1[aout]`;
  fs.mkdirSync(path.dirname(outWavPath), { recursive: true });
  await execFileAsync(
    'ffmpeg',
    ['-y', ...inputs, '-filter_complex', filterComplex, '-map', '[aout]', '-c:a', 'pcm_s16le', outWavPath],
    { windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 120_000 },
  );
}

/**
 * Generates free multi-character Vietnamese neural voiceover for EVERY shot in an episode,
 * measures real spoken duration via `ffprobe`, optionally updates `shots.duration_sec`
 * (Voiceover-Driven Timing!), and saves the master combined VO WAV onto `episodes.voiceover_path`.
 */
export async function generateEpisodeFreeVietnameseVoiceover(
  db: DatabaseSync,
  episodeId: string,
  req: GenerateFreeVietnameseVoRequest,
  overrideDataDir?: string,
): Promise<GenerateFreeVietnameseVoResponse> {
  const episode = db.prepare('SELECT * FROM episodes WHERE id = ?').get(episodeId) as
    | Record<string, unknown>
    | undefined;
  if (!episode) {
    throw new Error(`Episode "${episodeId}" not found.`);
  }

  const shots = db
    .prepare('SELECT * FROM shots WHERE episode_id = ? ORDER BY shot_index ASC')
    .all(episodeId) as Array<Record<string, unknown>>;
  if (shots.length === 0) {
    throw new Error(`Episode "${episodeId}" has no shots to voice.`);
  }

  const { artifactsDir } = resolveDataPaths(overrideDataDir);
  const epAudioDir = path.join(artifactsDir, 'audio', sanitizeSlug(episodeId));
  const tmpWorkDir = path.join(epAudioDir, `_tmp_tts_${Date.now()}`);
  fs.mkdirSync(epAudioDir, { recursive: true });
  fs.mkdirSync(tmpWorkDir, { recursive: true });

  const timings: ShotVoiceoverTiming[] = [];
  const concatInputs: Array<{ wavPath: string; gapAfterSec: number }> = [];
  let provider: 'google_translate_vi_ffmpeg' | 'offline_fallback' = 'google_translate_vi_ffmpeg';
  let cursorSec = 0;

  try {
    for (let i = 0; i < shots.length; i++) {
      const sh = shots[i]!;
      const shotId = String(sh.id);
      const shotCode = String(sh.shot_code);
      const rawNarration = String(sh.narration_vi ?? sh.subtitle_text ?? '').trim();
      const spokenText = rawNarration || `Cảnh ${i + 1}`;
      const segments = parseVietnameseDialogueSegments(
        spokenText,
        req.defaultVoiceProfile,
        req.multiCharacterAutoDetect,
      );

      const shotWavPath = path.join(epAudioDir, `${sanitizeSlug(shotCode)}_vo.wav`);
      if (segments.length === 1) {
        const res = await synthesizeSegmentToWav(
          segments[0]!,
          shotWavPath,
          tmpWorkDir,
          `sh${i}_s0`,
          req.allowOfflineFallback,
        );
        if (res.provider === 'offline_fallback') provider = 'offline_fallback';
      } else {
        const segWavs: Array<{ wavPath: string; gapAfterSec: number }> = [];
        for (let sIdx = 0; sIdx < segments.length; sIdx++) {
          const segWav = path.join(tmpWorkDir, `sh${i}_seg${sIdx}.wav`);
          const res = await synthesizeSegmentToWav(
            segments[sIdx]!,
            segWav,
            tmpWorkDir,
            `sh${i}_s${sIdx}`,
            req.allowOfflineFallback,
          );
          if (res.provider === 'offline_fallback') provider = 'offline_fallback';
          segWavs.push({ wavPath: segWav, gapAfterSec: 0.22 });
        }
        await concatWavFilesWithGaps(segWavs, shotWavPath, tmpWorkDir);
      }

      const probed = await probeMedia(shotWavPath);
      const audioDurationSec = Math.max(1.2, Number(probed.durationSec || 2.5));
      const padSec = req.pauseBetweenShotsSec;
      const isLastShot = i === shots.length - 1;
      // Default NLE crossfade allowance (0.25s) on non-final clips so visual cuts & VO stay locked within ~30ms across 18–60 shots
      const crossfadeAllowance = isLastShot ? 0 : 0.25;
      const syncedShotDurationSec = Math.max(
        3.0,
        Math.min(20.0, Math.round((audioDurationSec + padSec + crossfadeAllowance) * 100) / 100),
      );

      if (req.syncShotDurations) {
        db.prepare('UPDATE shots SET duration_sec = ? WHERE id = ?').run(
          syncedShotDurationSec,
          shotId,
        );
      }

      // Compute exact post-speech silence gap so `audioDurationSec + effectiveGapSec === syncedShotDurationSec - crossfadeAllowance`
      // preventing any cumulative drift even when short shots are clamped to 3.0s!
      const effectiveGapSec = isLastShot
        ? 0
        : Math.max(
            0.05,
            Math.round((syncedShotDurationSec - crossfadeAllowance - audioDurationSec) * 1000) /
              1000,
          );

      const startSec = Math.round(cursorSec * 100) / 100;
      const endSec = Math.round((cursorSec + audioDurationSec) * 100) / 100;
      const leadVoice = segments[0]!;

      timings.push({
        shotId,
        shotCode,
        speaker: leadVoice.speaker,
        voiceProfile: leadVoice.voiceProfile,
        narrationVi: rawNarration,
        audioPath: shotWavPath,
        audioUrl: toArtifactUrl(artifactsDir, shotWavPath),
        audioDurationSec: Math.round(audioDurationSec * 100) / 100,
        syncedShotDurationSec,
        startSec,
        endSec,
      });

      concatInputs.push({
        wavPath: shotWavPath,
        gapAfterSec: effectiveGapSec,
      });
      cursorSec += audioDurationSec + effectiveGapSec;
    }

    const masterVoPath = path.join(epAudioDir, `voiceover_free_vi_${Date.now()}.wav`);
    await concatWavFilesWithGaps(concatInputs, masterVoPath, tmpWorkDir);
    const fullProbe = await probeMedia(masterVoPath);
    const totalDurationSec = Math.round((fullProbe.durationSec || cursorSec) * 100) / 100;
    const nowIso = new Date().toISOString();

    const voConfig = {
      source: 'free_vi_tts' as const,
      modelUsed:
        provider === 'offline_fallback'
          ? 'offline-fallback-tts'
          : 'Google Translate VI Neural + FFmpeg Multi-Voice',
      durationSec: totalDurationSec,
      provider,
      defaultVoiceProfile: req.defaultVoiceProfile,
      multiCharacterAutoDetect: req.multiCharacterAutoDetect,
      syncShotDurations: req.syncShotDurations,
      totalDurationSec,
      timings: timings.map((t) => ({
        shotId: t.shotId,
        shotCode: t.shotCode,
        speaker: t.speaker,
        voiceProfile: t.voiceProfile,
        startSec: t.startSec,
        endSec: t.endSec,
        audioDurationSec: t.audioDurationSec,
      })),
      updatedAt: nowIso,
      generatedAt: nowIso,
    };

    db.prepare(
      'UPDATE episodes SET voiceover_path = ?, voiceover_config_json = ?, updated_at = ? WHERE id = ?',
    ).run(masterVoPath, JSON.stringify(voConfig), nowIso, episodeId);

    return {
      ok: true,
      episodeId,
      provider,
      voiceoverPath: masterVoPath,
      voiceoverUrl: toArtifactUrl(artifactsDir, masterVoPath),
      totalDurationSec,
      shotCount: timings.length,
      syncedShotDurations: req.syncShotDurations,
      estimatedCostUsd: 0,
      timings,
    };
  } finally {
    try {
      fs.rmSync(tmpWorkDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
  }
}
