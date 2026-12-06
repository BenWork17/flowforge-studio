import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { GoogleGenAI, type GenerateContentConfig, type SpeechConfig } from '@google/genai';
import {
  PRICING_2026,
  sanitizeFlowPrompt,
  type AspectRatio,
  type ContinuityAxisKey,
  type ContinuityDefect,
  type Resolution,
  type VideoModelId,
} from '@shared/index';
import { loadSecrets } from '../db/client';

/**
 * Verified T12/2026 Active Gemini Model Chains (ai.google.dev/gemini-api/docs/models):
 * - NEVER use deprecated `gemini-2.5-flash` (deprecated 2026-12-01) or legacy `thinking_budget`.
 * - Text / Structured JSON / Vision QA / YouTube URL: `gemini-3.8-flash` -> `gemini-3.5-flash-lite`.
 * - Nano Banana Image Generation: `gemini-3.1-flash-image` -> `gemini-3.1-flash-lite-image` -> `gemini-nano-banana-2.1`.
 * - Vietnamese TTS: `gemini-3.8-flash-tts` -> `gemini-3.8-flash-lite-tts`.
 * - BGM Music: `lyria-3.5` via Interactions API.
 */
export const GEMINI_TEXT_PRIMARY_MODEL = 'gemini-3.8-flash';
export const GEMINI_TEXT_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_TEXT_MODEL_CHAIN = [
  GEMINI_TEXT_PRIMARY_MODEL,
  GEMINI_TEXT_FALLBACK_MODEL,
] as const;

export const GEMINI_IMAGE_MODEL_CHAIN = [
  'gemini-3.1-flash-image',
  'gemini-3.1-flash-lite-image',
  'gemini-nano-banana-2.1',
] as const;

export const GEMINI_TTS_PRIMARY_MODEL = 'gemini-3.8-flash-tts';
export const GEMINI_TTS_FALLBACK_MODEL = 'gemini-3.8-flash-lite-tts';
export const GEMINI_TTS_MODEL_CHAIN = [
  GEMINI_TTS_PRIMARY_MODEL,
  GEMINI_TTS_FALLBACK_MODEL,
] as const;

export const GEMINI_TTS_PREBUILT_VOICES = [
  'Kore',
  'Zephyr',
  'Puck',
  'Charon',
  'Aoede',
  'Fenrir',
  'Leda',
  'Orus',
] as const;

export const LYRIA_BGM_MODEL = 'lyria-3.5';

/**
 * Wraps raw signed 16-bit PCM bytes (e.g. Gemini TTS `audio/L16;rate=24000`) in a standard
 * 44-byte RIFF/WAVE header so FFmpeg, ffprobe, and HTML5 `<audio>` play it cleanly.
 * If the buffer already begins with `'RIFF'`, returns it unchanged.
 */
export function wrapRawPcmToWav(
  pcmBuffer: Buffer,
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16,
): Buffer {
  if (pcmBuffer.length >= 4 && pcmBuffer.subarray(0, 4).toString('ascii') === 'RIFF') {
    return pcmBuffer;
  }

  const safeRate = Math.max(8000, Math.min(192000, Math.round(sampleRate)));
  const safeChannels = Math.max(1, Math.min(8, Math.round(channels)));
  const safeBits =
    bitsPerSample === 8 || bitsPerSample === 24 || bitsPerSample === 32 ? bitsPerSample : 16;
  const byteRate = safeRate * safeChannels * (safeBits / 8);
  const blockAlign = safeChannels * (safeBits / 8);
  const dataSize = pcmBuffer.length;

  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 4, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 4, 'ascii');
  header.write('fmt ', 12, 4, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  header.writeUInt16LE(safeChannels, 22);
  header.writeUInt32LE(safeRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(safeBits, 34);
  header.write('data', 36, 4, 'ascii');
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]);
}

function parseSampleRateFromMimeType(mimeType: string | undefined, fallback = 24000): number {
  if (!mimeType) return fallback;
  const m = mimeType.match(/rate=(\d+)/i);
  if (m && m[1]) {
    const parsed = Number(m[1]);
    if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 192000) {
      return parsed;
    }
  }
  return fallback;
}

function inferImageMimeType(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  return trimmed;
}

function extractBalancedJson(raw: string): string | null {
  const stripped = stripMarkdownFences(raw);
  const start = stripped.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < stripped.length; i++) {
    const ch = stripped[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return stripped.slice(start, i + 1);
      }
    }
  }
  return null;
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export interface GenerateJsonLiveOptions {
  prompt: string;
  systemInstruction?: string;
  responseSchema?: unknown;
  temperature?: number;
  maxOutputTokens?: number;
  model?: string;
}

export interface GenerateJsonLiveResult<T> {
  ok: boolean;
  data: T | null;
  modelUsed: string | null;
  error: string | null;
}

export interface GenerateImageLiveOptions {
  prompt: string;
  aspectRatio?: AspectRatio;
  outputPath: string;
  modelId?: string;
}

export interface GenerateImageLiveResult {
  ok: boolean;
  filePath: string | null;
  modelUsed: string | null;
  error: string | null;
}

export interface GenerateVoiceoverLiveOptions {
  text: string;
  voiceName?: string;
  multiSpeaker?: boolean;
  speakerVoices?: Array<{ speaker: string; voiceName: string }>;
  model?: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts';
}

export interface GenerateVoiceoverLiveResult {
  ok: boolean;
  liveOnlyRequired: boolean;
  audioBuffer: Buffer | null;
  mimeType: 'audio/wav';
  modelUsed: string | null;
  estimatedCostUsd: number;
  error: string | null;
}

export interface GenerateLyriaBgmLiveOptions {
  prompt: string;
  bpm?: number;
}

export interface GenerateLyriaBgmLiveResult {
  ok: boolean;
  liveOnlyRequired: boolean;
  audioBuffer: Buffer | null;
  mimeType: string;
  extension: '.mp3' | '.wav';
  modelUsed: string | null;
  estimatedCostUsd: number;
  error: string | null;
}

export interface AuditTakeMultimodalOptions {
  takeFrames: Array<{ label: 'head' | 'mid' | 'tail'; timeSec: number; path: string }>;
  biblePortraits?: Array<{ name: string; roleTag?: string; path: string }>;
  prevLastFramePath?: string | null;
  shotPrompt: string;
  styleToken?: string;
  lightingLock?: string;
  shotCode: string;
}

export interface AuditTakeMultimodalResult {
  scores: Record<ContinuityAxisKey, number>;
  defects: ContinuityDefect[];
  recommendedTrimStartSec: number | null;
  recommendedTrimEndSec: number | null;
  retakeFixPrompt: string | null;
  negativePromptAdditions: string[];
  recommendation: string;
  modelUsed: string;
  bibleReferencesUsed: number;
}

/**
 * Dual Official Google GenAI Adapter (T12/2026 Verified):
 * - Track A (`GEMINI_API_KEY`, AI Studio Paid Tier):
 *   gemini-3.8-flash / gemini-3.5-flash-lite (Text, Structured JSON, Vision QA, Live-Only YouTube URL),
 *   gemini-3.1-flash-image (Nano Banana character/keyframe images),
 *   gemini-omni-1.2-flash (Interactions API + Standalone Upscaling), Lyria 3.5 music, Gemini 3.8 TTS.
 * - Track B (`VERTEX_API_KEY` Express Mode or GCP Project/Location):
 *   veo-3.1-lite-generate-001, veo-3.1-fast-generate-001, veo-3.1-generate-001 via `generateVideos`.
 *   NOTE: Gemini Developer API `veo-3.1-*-preview` models were shut down on 2026-10-22.
 */
export class DualGoogleAiAdapter {
  constructor(private readonly overrideDataDir?: string) {}

  getCredentialStatus(): {
    hasGeminiApiKey: boolean;
    hasVertexCredentials: boolean;
    vertexProjectId: string;
    vertexLocation: string;
  } {
    const s = loadSecrets(this.overrideDataDir);
    return {
      hasGeminiApiKey: s.geminiApiKey.trim().length > 0,
      hasVertexCredentials:
        s.vertexApiKey.trim().length > 0 || s.vertexProjectId.trim().length > 0,
      vertexProjectId: s.vertexProjectId,
      vertexLocation: s.vertexLocation || 'us-central1',
    };
  }

  private createAiStudioClient(): GoogleGenAI | null {
    const s = loadSecrets(this.overrideDataDir);
    if (!s.geminiApiKey.trim()) return null;
    return new GoogleGenAI({ apiKey: s.geminiApiKey.trim() });
  }

  private createVertexClient(): GoogleGenAI | null {
    const s = loadSecrets(this.overrideDataDir);
    if (s.vertexApiKey.trim()) {
      return new GoogleGenAI({ vertexai: true, apiKey: s.vertexApiKey.trim() });
    }
    if (s.vertexProjectId.trim()) {
      return new GoogleGenAI({
        vertexai: true,
        project: s.vertexProjectId.trim(),
        location: s.vertexLocation || 'us-central1',
      });
    }
    return null;
  }

  private buildTextModelChain(preferred?: string): string[] {
    const base = preferred?.trim() || GEMINI_TEXT_PRIMARY_MODEL;
    const chain = [base];
    for (const m of GEMINI_TEXT_MODEL_CHAIN) {
      if (!chain.includes(m)) chain.push(m);
    }
    return chain;
  }

  private buildImageModelChain(preferred?: string): string[] {
    const normalized =
      preferred === 'nano-banana-2.1' ? 'gemini-3.1-flash-image' : preferred?.trim();
    const chain: string[] = [];
    if (normalized) chain.push(normalized);
    for (const m of GEMINI_IMAGE_MODEL_CHAIN) {
      if (!chain.includes(m)) chain.push(m);
    }
    return chain;
  }

  /**
   * Backward-compatible free-text helper using verified T12/2026 chain
   * (`gemini-3.8-flash` -> `gemini-3.5-flash-lite`). Never passes legacy `thinking_budget`.
   */
  async generateTextLive(
    prompt: string,
    model = GEMINI_TEXT_PRIMARY_MODEL,
  ): Promise<string | null> {
    const client = this.createAiStudioClient();
    if (!client) return null;

    for (const candidateModel of this.buildTextModelChain(model)) {
      try {
        const response = await client.models.generateContent({
          model: candidateModel,
          contents: prompt,
        });
        const text = response.text?.trim() ?? '';
        if (text.length > 0) return text;
      } catch {
        // Fall through to next active model in verified chain
      }
    }
    return null;
  }

  /**
   * Structured JSON generation with explicit error reporting (NEVER swallows errors silently).
   * Primary: `gemini-3.8-flash`, automatic fallback: `gemini-3.5-flash-lite`.
   */
  async generateJsonLive<T>(opts: GenerateJsonLiveOptions): Promise<GenerateJsonLiveResult<T>> {
    const client = this.createAiStudioClient();
    if (!client) {
      return {
        ok: false,
        data: null,
        modelUsed: null,
        error: 'GEMINI_API_KEY chưa được cấu hình trong /settings.',
      };
    }

    const errors: string[] = [];
    const models = this.buildTextModelChain(opts.model);

    for (const candidateModel of models) {
      const baseConfig: GenerateContentConfig = {
        responseMimeType: 'application/json',
        ...(opts.systemInstruction ? { systemInstruction: opts.systemInstruction } : {}),
        ...(typeof opts.temperature === 'number' ? { temperature: opts.temperature } : {}),
        ...(typeof opts.maxOutputTokens === 'number'
          ? { maxOutputTokens: opts.maxOutputTokens }
          : {}),
      };

      const attemptConfigs: GenerateContentConfig[] = opts.responseSchema
        ? [{ ...baseConfig, responseJsonSchema: opts.responseSchema }, baseConfig]
        : [baseConfig];

      for (const config of attemptConfigs) {
        try {
          const response = await client.models.generateContent({
            model: candidateModel,
            contents: opts.prompt,
            config,
          });
          const rawText = response.text ?? '';
          if (!rawText.trim()) {
            errors.push(`${candidateModel}: phản hồi rỗng.`);
            continue;
          }
          const jsonText = extractBalancedJson(rawText) ?? stripMarkdownFences(rawText);
          const parsed = JSON.parse(jsonText) as T;
          return {
            ok: true,
            data: parsed,
            modelUsed: candidateModel,
            error: null,
          };
        } catch (err) {
          errors.push(`${candidateModel}: ${formatErrorMessage(err)}`);
        }
      }
    }

    return {
      ok: false,
      data: null,
      modelUsed: null,
      error: errors.join(' | ') || 'Không thể sinh JSON từ Gemini Live API.',
    };
  }

  /**
   * Nano Banana Live Image Generation (`gemini-3.1-flash-image` -> `gemini-3.1-flash-lite-image` -> `gemini-nano-banana-2.1`).
   * Writes generated image bytes directly to `opts.outputPath` on local disk.
   */
  async generateImageLive(opts: GenerateImageLiveOptions): Promise<GenerateImageLiveResult> {
    const client = this.createAiStudioClient();
    if (!client) {
      return {
        ok: false,
        filePath: null,
        modelUsed: null,
        error: 'GEMINI_API_KEY chưa được cấu hình trong /settings.',
      };
    }

    const errors: string[] = [];
    const models = this.buildImageModelChain(opts.modelId);

    for (const candidateModel of models) {
      try {
        const config: GenerateContentConfig = {
          responseModalities: ['IMAGE'],
          ...(opts.aspectRatio
            ? {
                imageConfig: {
                  aspectRatio: opts.aspectRatio,
                },
              }
            : {}),
        };

        const response = await client.models.generateContent({
          model: candidateModel,
          contents: opts.prompt,
          config,
        });

        const parts = response.candidates?.[0]?.content?.parts ?? [];
        const imagePart = parts.find(
          (p) => typeof p.inlineData?.data === 'string' && p.inlineData.data.length > 0,
        );
        const b64 = imagePart?.inlineData?.data;

        if (!b64) {
          errors.push(`${candidateModel}: không trả về dữ liệu ảnh inlineData.`);
          continue;
        }

        const buffer = Buffer.from(b64, 'base64');
        if (buffer.length === 0) {
          errors.push(`${candidateModel}: dữ liệu ảnh trả về rỗng.`);
          continue;
        }

        fs.mkdirSync(path.dirname(opts.outputPath), { recursive: true });
        fs.writeFileSync(opts.outputPath, buffer);

        return {
          ok: true,
          filePath: opts.outputPath,
          modelUsed: candidateModel,
          error: null,
        };
      } catch (err) {
        errors.push(`${candidateModel}: ${formatErrorMessage(err)}`);
      }
    }

    return {
      ok: false,
      filePath: null,
      modelUsed: null,
      error: errors.join(' | ') || 'Không thể sinh ảnh qua Gemini Image API.',
    };
  }

  async analyzeYoutubeUrlLive(youtubeUrl: string): Promise<{
    liveOnlyBlocked: boolean;
    text: string | null;
    modelUsed?: string | null;
    error?: string;
  }> {
    const client = this.createAiStudioClient();
    if (!client) {
      return {
        liveOnlyBlocked: true,
        text: null,
        modelUsed: null,
        error:
          'YouTube URL Shot-DNA extraction is Live-Only and requires GEMINI_API_KEY in /settings.',
      };
    }

    const errors: string[] = [];
    for (const candidateModel of GEMINI_TEXT_MODEL_CHAIN) {
      try {
        const response = await client.models.generateContent({
          model: candidateModel,
          contents: [
            {
              role: 'user',
              parts: [
                { fileData: { fileUri: youtubeUrl, mimeType: 'video/mp4' } },
                {
                  text: 'Analyze only the visual editing pacing, approximate scene cut timestamps (seconds), average shot length, and hook structure. Return concise JSON with keys: durationSec, sceneCutTimestampsSec, averageShotLengthSec, pacingProfile.',
                },
              ],
            },
          ],
        });
        return {
          liveOnlyBlocked: false,
          text: response.text ?? null,
          modelUsed: candidateModel,
        };
      } catch (err) {
        errors.push(`${candidateModel}: ${formatErrorMessage(err)}`);
      }
    }

    return {
      liveOnlyBlocked: false,
      text: null,
      modelUsed: null,
      error: errors.join(' | '),
    };
  }

  async auditFramesWithVisionLive(opts: {
    framePaths: string[];
    bibleSummary: string;
    shotPrompt: string;
  }): Promise<{
    scores: Record<
      | 'character_identity'
      | 'wardrobe_props'
      | 'lighting_palette'
      | 'camera_motion'
      | 'artifacts_text_warp',
      number
    >;
    recommendation: string;
    modelUsed?: string;
  } | null> {
    const client = this.createAiStudioClient();
    if (!client) return null;

    const existingFrames = opts.framePaths.filter((p) => fs.existsSync(p)).slice(0, 3);
    if (existingFrames.length === 0) return null;

    const imageParts = existingFrames.map((fp) => ({
      inlineData: {
        mimeType: fp.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg',
        data: fs.readFileSync(fp).toString('base64'),
      },
    }));

    for (const candidateModel of GEMINI_TEXT_MODEL_CHAIN) {
      try {
        const response = await client.models.generateContent({
          model: candidateModel,
          contents: [
            {
              role: 'user',
              parts: [
                ...imageParts,
                {
                  text: `Audit visual continuity against Bible: ${opts.bibleSummary}. Shot prompt: ${opts.shotPrompt}. Return JSON ONLY: {"character_identity":0-10,"wardrobe_props":0-10,"lighting_palette":0-10,"camera_motion":0-10,"artifacts_text_warp":0-10,"recommendation":"short Vietnamese advice"}`,
                },
              ],
            },
          ],
          config: {
            responseMimeType: 'application/json',
          },
        });

        const raw = response.text ?? '';
        const jsonText = extractBalancedJson(raw);
        if (!jsonText) continue;
        const parsed = JSON.parse(jsonText) as Record<string, unknown>;
        const clamp = (v: unknown) => Math.max(0, Math.min(10, Number(v) || 7));
        return {
          scores: {
            character_identity: clamp(parsed.character_identity),
            wardrobe_props: clamp(parsed.wardrobe_props),
            lighting_palette: clamp(parsed.lighting_palette),
            camera_motion: clamp(parsed.camera_motion),
            artifacts_text_warp: clamp(parsed.artifacts_text_warp),
          },
          recommendation: String(
            parsed.recommendation ?? `Đã kiểm tra frame bằng Gemini Vision (${candidateModel}).`,
          ),
          modelUsed: candidateModel,
        };
      } catch {
        // Fallback to next verified model in chain
      }
    }

    return null;
  }

  /**
   * Gemini 3.8 Live Vietnamese Voiceover TTS (`gemini-3.8-flash-tts` -> `gemini-3.8-flash-lite-tts`).
   * Supports single prebuilt voice or 2-speaker `multiSpeakerVoiceConfig`.
   * Automatically wraps raw 24kHz 16-bit PCM into valid RIFF/WAVE via `wrapRawPcmToWav`.
   */
  async generateVietnameseVoiceoverLive(
    opts: GenerateVoiceoverLiveOptions,
  ): Promise<GenerateVoiceoverLiveResult> {
    const cleanText = opts.text.normalize('NFC').trim();
    if (!cleanText) {
      return {
        ok: false,
        liveOnlyRequired: false,
        audioBuffer: null,
        mimeType: 'audio/wav',
        modelUsed: null,
        estimatedCostUsd: 0,
        error: 'Nội dung lời đọc trống — cần có kịch bản hoặc narrationVi để tạo giọng đọc.',
      };
    }

    const client = this.createAiStudioClient();
    if (!client) {
      return {
        ok: false,
        liveOnlyRequired: true,
        audioBuffer: null,
        mimeType: 'audio/wav',
        modelUsed: null,
        estimatedCostUsd: 0,
        error:
          'GEMINI_API_KEY chưa được cấu hình trong /settings. Hãy thêm khóa API để dùng Gemini 3.8 TTS hoặc tải lên file giọng đọc (.wav/.mp3) thủ công.',
      };
    }

    const models: string[] = [];
    if (opts.model) models.push(opts.model);
    for (const m of GEMINI_TTS_MODEL_CHAIN) {
      if (!models.includes(m)) models.push(m);
    }

    const speechConfig: SpeechConfig =
      opts.multiSpeaker && Array.isArray(opts.speakerVoices) && opts.speakerVoices.length >= 2
        ? {
            multiSpeakerVoiceConfig: {
              speakerVoiceConfigs: opts.speakerVoices.slice(0, 2).map((sv) => ({
                speaker: sv.speaker.trim(),
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: sv.voiceName.trim() || 'Kore',
                  },
                },
              })),
            },
          }
        : {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: opts.voiceName?.trim() || 'Kore',
              },
            },
          };

    const errors: string[] = [];
    for (const candidateModel of models) {
      try {
        const config: GenerateContentConfig = {
          responseModalities: ['AUDIO'],
          speechConfig,
        };
        const response = await client.models.generateContent({
          model: candidateModel,
          contents: cleanText,
          config,
        });

        const parts = response.candidates?.[0]?.content?.parts ?? [];
        const audioPart = parts.find(
          (p) => typeof p.inlineData?.data === 'string' && p.inlineData.data.length > 0,
        );
        const b64 = audioPart?.inlineData?.data;
        if (!b64) {
          errors.push(`${candidateModel}: không trả về dữ liệu âm thanh inlineData.`);
          continue;
        }

        const rawBuf = Buffer.from(b64, 'base64');
        if (rawBuf.length === 0) {
          errors.push(`${candidateModel}: dữ liệu âm thanh trả về rỗng.`);
          continue;
        }

        const sampleRate = parseSampleRateFromMimeType(audioPart?.inlineData?.mimeType, 24000);
        const wavBuf = wrapRawPcmToWav(rawBuf, sampleRate, 1, 16);
        const estimatedSec = Math.max(1, (wavBuf.length - 44) / (sampleRate * 2));
        const estimatedCostUsd =
          Math.round(
            (estimatedSec / 60) * PRICING_2026.geminiDeveloperApi.gemini38TtsPerMinuteUsd * 10000,
          ) / 10000;

        return {
          ok: true,
          liveOnlyRequired: false,
          audioBuffer: wavBuf,
          mimeType: 'audio/wav',
          modelUsed: candidateModel,
          estimatedCostUsd,
          error: null,
        };
      } catch (err) {
        errors.push(`${candidateModel}: ${formatErrorMessage(err)}`);
      }
    }

    return {
      ok: false,
      liveOnlyRequired: false,
      audioBuffer: null,
      mimeType: 'audio/wav',
      modelUsed: null,
      estimatedCostUsd: 0,
      error: errors.join(' | ') || 'Không thể sinh giọng đọc qua Gemini 3.8 TTS.',
    };
  }

  /**
   * Lyria 3.5 Instrumental BGM Generation via `POST /v1beta/interactions` (`store: false`).
   * Cleanly fails with an explicit notice when `GEMINI_API_KEY` is missing or endpoint unavailable.
   */
  async generateLyriaBgmLive(
    opts: GenerateLyriaBgmLiveOptions,
  ): Promise<GenerateLyriaBgmLiveResult> {
    const cleanPrompt = opts.prompt.trim();
    if (!cleanPrompt) {
      return {
        ok: false,
        liveOnlyRequired: false,
        audioBuffer: null,
        mimeType: 'audio/mpeg',
        extension: '.mp3',
        modelUsed: null,
        estimatedCostUsd: 0,
        error: 'Prompt nhạc nền không được để trống.',
      };
    }

    const secrets = loadSecrets(this.overrideDataDir);
    const apiKey = secrets.geminiApiKey.trim();
    if (!apiKey) {
      return {
        ok: false,
        liveOnlyRequired: true,
        audioBuffer: null,
        mimeType: 'audio/mpeg',
        extension: '.mp3',
        modelUsed: null,
        estimatedCostUsd: 0,
        error:
          'GEMINI_API_KEY chưa được cấu hình trong /settings. Hãy thêm khóa API để sinh nhạc Lyria 3.5 hoặc tải lên file nhạc nền (.mp3/.wav) thủ công.',
      };
    }

    const bpmSuffix =
      typeof opts.bpm === 'number' && Number.isFinite(opts.bpm)
        ? ` Tempo: ${Math.max(60, Math.min(200, Math.round(opts.bpm)))} BPM.`
        : '';
    const fullPrompt = `${cleanPrompt}.${bpmSuffix} Instrumental cinematic background music, no vocals.`;

    try {
      const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          model: LYRIA_BGM_MODEL,
          input: fullPrompt,
          store: false,
        }),
        signal: AbortSignal.timeout(45_000),
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        return {
          ok: false,
          liveOnlyRequired: false,
          audioBuffer: null,
          mimeType: 'audio/mpeg',
          extension: '.mp3',
          modelUsed: null,
          estimatedCostUsd: 0,
          error: `Lyria 3.5 trả về HTTP ${resp.status}${errText ? `: ${errText.slice(0, 220)}` : ''}. Bạn có thể tải lên file nhạc nền (.mp3/.wav) trực tiếp.`,
        };
      }

      const payload = (await resp.json()) as Record<string, unknown>;
      const extracted = extractAudioFromInteractionsPayload(payload);
      if (!extracted) {
        return {
          ok: false,
          liveOnlyRequired: false,
          audioBuffer: null,
          mimeType: 'audio/mpeg',
          extension: '.mp3',
          modelUsed: null,
          estimatedCostUsd: 0,
          error:
            'Lyria 3.5 không trả về dữ liệu âm thanh nhị phân trong phản hồi. Hãy tải lên file nhạc nền (.mp3/.wav) thủ công.',
        };
      }

      const isMp3 =
        /mpeg|mp3/i.test(extracted.mimeType) ||
        (extracted.buffer.length >= 3 &&
          extracted.buffer.subarray(0, 3).toString('ascii') === 'ID3') ||
        (extracted.buffer.length >= 2 &&
          extracted.buffer[0] === 0xff &&
          (extracted.buffer[1]! & 0xe0) === 0xe0);

      if (isMp3) {
        return {
          ok: true,
          liveOnlyRequired: false,
          audioBuffer: extracted.buffer,
          mimeType: 'audio/mpeg',
          extension: '.mp3',
          modelUsed: LYRIA_BGM_MODEL,
          estimatedCostUsd: PRICING_2026.geminiDeveloperApi.lyria35PerTrackUsd,
          error: null,
        };
      }

      const rate = parseSampleRateFromMimeType(extracted.mimeType, 48000);
      const wavBuf = wrapRawPcmToWav(extracted.buffer, rate, 2, 16);
      return {
        ok: true,
        liveOnlyRequired: false,
        audioBuffer: wavBuf,
        mimeType: 'audio/wav',
        extension: '.wav',
        modelUsed: LYRIA_BGM_MODEL,
        estimatedCostUsd: PRICING_2026.geminiDeveloperApi.lyria35PerTrackUsd,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        liveOnlyRequired: false,
        audioBuffer: null,
        mimeType: 'audio/mpeg',
        extension: '.mp3',
        modelUsed: null,
        estimatedCostUsd: 0,
        error: `Lỗi gọi Lyria 3.5 (${formatErrorMessage(err)}). Bạn có thể tải lên file nhạc nền (.mp3/.wav) trực tiếp.`,
      };
    }
  }

  /**
   * 3-Frame Bible-Anchored Multimodal Vision QA:
   * Inspects up to `[3 take frames (head/mid/tail) + up to 3 Bible portraits + prevLastFramePath]`
   * via `gemini-3.8-flash` (fallback `gemini-3.5-flash-lite`) returning strict 5-axis scores,
   * itemized defects, trim recommendations, and surgical retake prompt patches.
   */
  async auditTakeMultimodal(
    opts: AuditTakeMultimodalOptions,
  ): Promise<AuditTakeMultimodalResult | null> {
    const client = this.createAiStudioClient();
    if (!client) return null;

    const validTakeFrames = opts.takeFrames
      .filter((f) => f.path && fs.existsSync(f.path))
      .slice(0, 3);
    if (validTakeFrames.length === 0) return null;

    const validBiblePortraits = (opts.biblePortraits ?? [])
      .filter((p) => p.path && fs.existsSync(p.path))
      .slice(0, 3);
    const hasPrevFrame = Boolean(opts.prevLastFramePath && fs.existsSync(opts.prevLastFramePath));

    const parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    > = [];

    for (const portrait of validBiblePortraits) {
      parts.push({
        text: `[BIBLE REFERENCE PORTRAIT: ${portrait.name}${portrait.roleTag ? ` (${portrait.roleTag})` : ''}]`,
      });
      parts.push({
        inlineData: {
          mimeType: inferImageMimeType(portrait.path),
          data: fs.readFileSync(portrait.path).toString('base64'),
        },
      });
    }

    if (hasPrevFrame && opts.prevLastFramePath) {
      parts.push({
        text: '[PREVIOUS SHOT LAST FRAME — verify lighting, wardrobe, and spatial continuity]',
      });
      parts.push({
        inlineData: {
          mimeType: inferImageMimeType(opts.prevLastFramePath),
          data: fs.readFileSync(opts.prevLastFramePath).toString('base64'),
        },
      });
    }

    for (const frame of validTakeFrames) {
      parts.push({
        text: `[TAKE FRAME ${frame.label.toUpperCase()} @ ${frame.timeSec.toFixed(2)}s]`,
      });
      parts.push({
        inlineData: {
          mimeType: inferImageMimeType(frame.path),
          data: fs.readFileSync(frame.path).toString('base64'),
        },
      });
    }

    const auditSchema = {
      type: 'object',
      properties: {
        character_identity: { type: 'number' },
        wardrobe_props: { type: 'number' },
        lighting_palette: { type: 'number' },
        camera_motion: { type: 'number' },
        artifacts_text_warp: { type: 'number' },
        defects: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              axis: {
                type: 'string',
                enum: [
                  'character_identity',
                  'wardrobe_props',
                  'lighting_palette',
                  'camera_motion',
                  'artifacts_text_warp',
                ],
              },
              severity: { type: 'string', enum: ['low', 'medium', 'high'] },
              description: { type: 'string' },
            },
            required: ['axis', 'severity', 'description'],
          },
        },
        recommendedTrimStartSec: { type: ['number', 'null'] },
        recommendedTrimEndSec: { type: ['number', 'null'] },
        retakeFixPrompt: { type: ['string', 'null'] },
        negativePromptAdditions: { type: 'array', items: { type: 'string' } },
        recommendation: { type: 'string' },
      },
      required: [
        'character_identity',
        'wardrobe_props',
        'lighting_palette',
        'camera_motion',
        'artifacts_text_warp',
        'defects',
        'recommendation',
      ],
    };

    parts.push({
      text: [
        `You are a senior film continuity supervisor auditing shot "${opts.shotCode}".`,
        `Target Shot Prompt: ${opts.shotPrompt}`,
        opts.styleToken ? `Visual Bible Style Lock: ${opts.styleToken}` : '',
        opts.lightingLock ? `Lighting Lock: ${opts.lightingLock}` : '',
        'Compare the 3 TAKE FRAMES (HEAD, MID, TAIL) against the BIBLE REFERENCE PORTRAITS and PREVIOUS SHOT LAST FRAME (if provided).',
        'Detect identity drift, wardrobe/prop mismatch, lighting shifts, warped hands/text/edges at head or tail.',
        'Return strict JSON ONLY with:',
        '- 5 scores from 0 to 10: character_identity, wardrobe_props, lighting_palette, camera_motion, artifacts_text_warp',
        '- defects: array of { axis, severity ("low"|"medium"|"high"), description (concise Vietnamese) }',
        '- recommendedTrimStartSec / recommendedTrimEndSec: number in seconds if trimming head/tail warp fixes the take, else null',
        '- retakeFixPrompt: natural cinematic English replacement prompt for Google Flow (NO snake_case tokens, NO spoken dialogue unless requested) if a retake is needed, else null',
        '- negativePromptAdditions: short English negative keywords to prevent the detected artifacts (e.g. "extra fingers", "warped face")',
        '- recommendation: concise actionable Vietnamese director note.',
      ]
        .filter(Boolean)
        .join('\n'),
    });

    const validAxes = new Set<ContinuityAxisKey>([
      'character_identity',
      'wardrobe_props',
      'lighting_palette',
      'camera_motion',
      'artifacts_text_warp',
    ]);

    for (const candidateModel of GEMINI_TEXT_MODEL_CHAIN) {
      const attemptConfigs: GenerateContentConfig[] = [
        { responseMimeType: 'application/json', responseJsonSchema: auditSchema },
        { responseMimeType: 'application/json' },
      ];

      for (const config of attemptConfigs) {
        try {
          const response = await client.models.generateContent({
            model: candidateModel,
            contents: [{ role: 'user', parts }],
            config,
          });

          const raw = response.text ?? '';
          const jsonText = extractBalancedJson(raw) ?? stripMarkdownFences(raw);
          if (!jsonText) continue;

          const parsed = JSON.parse(jsonText) as Record<string, unknown>;
          const clampScore = (v: unknown) => {
            const n = Number(v);
            return Number.isFinite(n) ? Math.round(Math.max(0, Math.min(10, n)) * 10) / 10 : 7;
          };

          const rawDefects = Array.isArray(parsed.defects) ? parsed.defects : [];
          const defects: ContinuityDefect[] = rawDefects
            .map((item) => {
              if (!item || typeof item !== 'object') return null;
              const rec = item as Record<string, unknown>;
              const axisRaw = String(rec.axis ?? 'artifacts_text_warp') as ContinuityAxisKey;
              const axis: ContinuityAxisKey = validAxes.has(axisRaw)
                ? axisRaw
                : 'artifacts_text_warp';
              const sevRaw = String(rec.severity ?? 'medium');
              const severity: 'low' | 'medium' | 'high' =
                sevRaw === 'low' || sevRaw === 'high' ? sevRaw : 'medium';
              const description = String(rec.description ?? '').trim();
              if (!description) return null;
              return { axis, severity, description };
            })
            .filter((d): d is ContinuityDefect => d !== null);

          const rawTrimStart =
            typeof parsed.recommendedTrimStartSec === 'number' &&
            Number.isFinite(parsed.recommendedTrimStartSec) &&
            parsed.recommendedTrimStartSec >= 0
              ? Math.round(parsed.recommendedTrimStartSec * 100) / 100
              : null;
          const rawTrimEnd =
            typeof parsed.recommendedTrimEndSec === 'number' &&
            Number.isFinite(parsed.recommendedTrimEndSec) &&
            parsed.recommendedTrimEndSec > 0
              ? Math.round(parsed.recommendedTrimEndSec * 100) / 100
              : null;

          const rawRetake =
            typeof parsed.retakeFixPrompt === 'string' && parsed.retakeFixPrompt.trim().length > 8
              ? sanitizeFlowPrompt(parsed.retakeFixPrompt.trim())
              : null;

          const negativePromptAdditions = Array.isArray(parsed.negativePromptAdditions)
            ? parsed.negativePromptAdditions
                .map((s) => String(s ?? '').trim())
                .filter(Boolean)
                .slice(0, 8)
            : [];

          return {
            scores: {
              character_identity: clampScore(parsed.character_identity),
              wardrobe_props: clampScore(parsed.wardrobe_props),
              lighting_palette: clampScore(parsed.lighting_palette),
              camera_motion: clampScore(parsed.camera_motion),
              artifacts_text_warp: clampScore(parsed.artifacts_text_warp),
            },
            defects,
            recommendedTrimStartSec: rawTrimStart,
            recommendedTrimEndSec: rawTrimEnd,
            retakeFixPrompt: rawRetake,
            negativePromptAdditions,
            recommendation:
              String(parsed.recommendation ?? '').trim() ||
              `Đã kiểm tra 3 frame đối chiếu Visual Bible bằng Gemini Vision (${candidateModel}).`,
            modelUsed: candidateModel,
            bibleReferencesUsed: validBiblePortraits.length + (hasPrevFrame ? 1 : 0),
          };
        } catch {
          // Try next config or fallback model
        }
      }
    }

    return null;
  }

  /**
   * Track A: Gemini Omni 1.2 Flash via Interactions API (supports Standalone Upscaling)
   * Track B: Vertex AI GA Veo 3.1 (`veo-3.1-lite/fast/generate-001`) via `generateVideos`
   * Immediately persists output video to local disk before 48h remote Files TTL.
   */
  async generateVideoLiveIfConfigured(opts: {
    modelId: VideoModelId;
    prompt: string;
    aspectRatio: AspectRatio;
    resolution: Resolution;
    durationSec: number;
    outMp4Path: string;
    standaloneUpscaleSourcePath?: string;
  }): Promise<{
    usedLiveApi: boolean;
    track: 'gemini_omni_api' | 'vertex_veo_api' | 'dry_run_fallback';
    note: string;
  }> {
    if (opts.modelId === 'gemini-omni-1.2-flash') {
      const client = this.createAiStudioClient();
      if (!client) {
        return {
          usedLiveApi: false,
          track: 'dry_run_fallback',
          note: 'GEMINI_API_KEY chưa cấu hình — dùng local FFmpeg sample thay thế an toàn.',
        };
      }
      // Interactions API (`client.interactions.create`) for Omni Flash + Standalone Upscaling
      const interactionsApi = (
        client as unknown as {
          interactions?: {
            create?: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
          };
        }
      ).interactions;

      if (!interactionsApi?.create) {
        return {
          usedLiveApi: false,
          track: 'dry_run_fallback',
          note: 'SDK Interactions endpoint chưa sẵn sàng trên key hiện tại — fallback local FFmpeg an toàn.',
        };
      }

      try {
        const res = await interactionsApi.create({
          model: 'gemini-omni-1.2-flash',
          input: opts.prompt,
          generation_config: {
            aspect_ratio: opts.aspectRatio,
            resolution: opts.resolution,
            duration_seconds: opts.durationSec,
            ...(opts.standaloneUpscaleSourcePath ? { mode: 'standalone_upscale' } : {}),
          },
        });
        const videoBytesB64 = (res as { videoBytesBase64?: string }).videoBytesBase64;
        if (videoBytesB64) {
          fs.mkdirSync(path.dirname(opts.outMp4Path), { recursive: true });
          fs.writeFileSync(opts.outMp4Path, Buffer.from(videoBytesB64, 'base64'));
          return {
            usedLiveApi: true,
            track: 'gemini_omni_api',
            note: 'Generated via Gemini Developer API (gemini-omni-1.2-flash Interactions API) & saved locally (<48h TTL).',
          };
        }
        return {
          usedLiveApi: false,
          track: 'dry_run_fallback',
          note: 'Interactions API returned non-binary payload — fallback local FFmpeg sample.',
        };
      } catch (err) {
        return {
          usedLiveApi: false,
          track: 'dry_run_fallback',
          note: `Gemini Omni API fallback (${formatErrorMessage(err)}).`,
        };
      }
    }

    if (opts.modelId.startsWith('veo-3.1')) {
      const vertex = this.createVertexClient();
      if (!vertex) {
        return {
          usedLiveApi: false,
          track: 'dry_run_fallback',
          note: 'VERTEX_API_KEY / GCP Project chưa cấu hình (veo-3.1-*-preview trên AI Studio đã ngừng từ 22/10/2026) — dùng local FFmpeg sample.',
        };
      }
      try {
        const operation = await vertex.models.generateVideos({
          model: opts.modelId,
          prompt: opts.prompt,
          config: {
            aspectRatio: opts.aspectRatio,
            durationSeconds: Math.min(8, Math.max(4, Math.round(opts.durationSec))),
          },
        });
        const videoData = (
          operation as unknown as {
            response?: { generatedVideos?: Array<{ video?: { videoBytes?: string } }> };
          }
        )?.response?.generatedVideos?.[0]?.video?.videoBytes;

        if (videoData) {
          fs.mkdirSync(path.dirname(opts.outMp4Path), { recursive: true });
          fs.writeFileSync(opts.outMp4Path, Buffer.from(videoData, 'base64'));
          return {
            usedLiveApi: true,
            track: 'vertex_veo_api',
            note: `Generated via Vertex AI GA (${opts.modelId}) & persisted locally.`,
          };
        }
        return {
          usedLiveApi: false,
          track: 'dry_run_fallback',
          note: `Vertex AI ${opts.modelId} operation pending/non-inline — fallback local FFmpeg sample.`,
        };
      } catch (err) {
        return {
          usedLiveApi: false,
          track: 'dry_run_fallback',
          note: `Vertex Veo fallback (${formatErrorMessage(err)}).`,
        };
      }
    }

    return {
      usedLiveApi: false,
      track: 'dry_run_fallback',
      note: 'Manual Flow UI model — routed via Flow Companion Bridge or local FFmpeg.',
    };
  }
}

export function recordAiAssistLog(
  db: DatabaseSync,
  entry: {
    feature: string;
    mode: 'dry_run' | 'live_gemini' | 'live_vertex';
    entityType?: string;
    entityId?: string;
    inputSummary: string;
    outputSummary: string;
    latencyMs: number;
    estimatedCostUsd?: number;
  },
): string {
  const id = `ailog_${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO ai_assist_logs (
      id, feature, mode, entity_type, entity_id,
      input_summary, output_summary, latency_ms, estimated_cost_usd, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    entry.feature,
    entry.mode,
    entry.entityType ?? 'global',
    entry.entityId ?? '',
    entry.inputSummary.slice(0, 500),
    entry.outputSummary.slice(0, 500),
    Math.max(0, Math.round(entry.latencyMs)),
    entry.estimatedCostUsd ?? 0,
    new Date().toISOString(),
  );
  return id;
}

function extractAudioFromInteractionsPayload(
  payload: Record<string, unknown>,
): { buffer: Buffer; mimeType: string } | null {
  const candidates: Array<{ data: string; mimeType: string }> = [];

  const inspectItem = (item: unknown): void => {
    if (!item || typeof item !== 'object') return;
    const rec = item as Record<string, unknown>;
    const mime = String(rec.mime_type ?? rec.mimeType ?? 'audio/mpeg');

    if (typeof rec.data === 'string' && rec.data.length > 64) {
      candidates.push({ data: rec.data, mimeType: mime });
    }
    if (typeof rec.audioBytesBase64 === 'string' && rec.audioBytesBase64.length > 64) {
      candidates.push({ data: rec.audioBytesBase64, mimeType: mime });
    }
    if (rec.inlineData && typeof rec.inlineData === 'object') {
      const idata = rec.inlineData as Record<string, unknown>;
      if (typeof idata.data === 'string' && idata.data.length > 64) {
        candidates.push({
          data: idata.data,
          mimeType: String(idata.mimeType ?? idata.mime_type ?? mime),
        });
      }
    }
    if (rec.audio && typeof rec.audio === 'object') {
      inspectItem(rec.audio);
    }
    if (Array.isArray(rec.parts)) {
      for (const p of rec.parts) inspectItem(p);
    }
    if (rec.content && typeof rec.content === 'object') {
      inspectItem(rec.content);
    }
  };

  inspectItem(payload);
  if (Array.isArray(payload.outputs)) {
    for (const out of payload.outputs) inspectItem(out);
  }
  if (payload.output && typeof payload.output === 'object') {
    inspectItem(payload.output);
  }
  if (Array.isArray(payload.candidates)) {
    for (const cand of payload.candidates) inspectItem(cand);
  }

  const hit = candidates[0];
  if (!hit) return null;
  const buf = Buffer.from(hit.data, 'base64');
  return buf.length > 0 ? { buffer: buf, mimeType: hit.mimeType } : null;
}

/**
 * Convenience top-level wrappers delegating to `DualGoogleAiAdapter` so routes and services
 * can call them directly without boilerplate instantiation.
 */
export async function generateVietnameseVoiceoverLive(
  opts: GenerateVoiceoverLiveOptions,
  overrideDataDir?: string,
): Promise<GenerateVoiceoverLiveResult> {
  return new DualGoogleAiAdapter(overrideDataDir).generateVietnameseVoiceoverLive(opts);
}

export async function generateLyriaBgmLive(
  opts: GenerateLyriaBgmLiveOptions,
  overrideDataDir?: string,
): Promise<GenerateLyriaBgmLiveResult> {
  return new DualGoogleAiAdapter(overrideDataDir).generateLyriaBgmLive(opts);
}

export async function auditTakeMultimodal(
  opts: AuditTakeMultimodalOptions,
  overrideDataDir?: string,
): Promise<AuditTakeMultimodalResult | null> {
  return new DualGoogleAiAdapter(overrideDataDir).auditTakeMultimodal(opts);
}
