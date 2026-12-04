import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { GoogleGenAI, type GenerateContentConfig } from '@google/genai';
import type { AspectRatio, Resolution, VideoModelId } from '@shared/index';
import { loadSecrets } from '../db/client';

/**
 * Verified T12/2026 Active Gemini Model Chains (ai.google.dev/gemini-api/docs/models):
 * - NEVER use deprecated `gemini-2.5-flash` (deprecated 2026-12-01) or legacy `thinking_budget`.
 * - Text / Structured JSON / Vision QA / YouTube URL: `gemini-3.8-flash` -> `gemini-3.5-flash-lite`.
 * - Nano Banana Image Generation: `gemini-3.1-flash-image` -> `gemini-3.1-flash-lite-image` -> `gemini-nano-banana-2.1`.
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
