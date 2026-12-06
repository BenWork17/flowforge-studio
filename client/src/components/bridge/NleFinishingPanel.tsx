import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  Film,
  Mic,
  Music,
  RefreshCw,
  Settings,
  Sliders,
  Sparkles,
  Subtitles,
  Upload,
  Volume2,
} from 'lucide-react';
import type {
  BridgeQueueItem,
  RenderFinishingResponse,
  SubtitlePreset,
} from '@shared/index';
import { api, resolveArtifactUrl } from '@/lib/api';
import { navigateTo } from '@/lib/router';
import { useStudioStore } from '@/lib/store';

interface NleFinishingPanelProps {
  item: BridgeQueueItem;
  geminiConfigured: boolean;
  onRefresh: () => Promise<void>;
}

const VOICE_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'Kore', label: 'Kore — Nữ rõ ràng, tự tin' },
  { id: 'Zephyr', label: 'Zephyr — Trẻ trung, năng động' },
  { id: 'Puck', label: 'Puck — Nam tự nhiên, hoạt bát' },
  { id: 'Charon', label: 'Charon — Nam trầm điện ảnh' },
  { id: 'Aoede', label: 'Aoede — Nữ ấm áp, kể chuyện' },
  { id: 'Fenrir', label: 'Fenrir — Nam mạnh mẽ, trailer' },
];

const SUBTITLE_PRESETS: Array<{ id: SubtitlePreset; label: string; hint: string }> = [
  {
    id: 'tiktok_bold',
    label: 'TikTok Nổi Bật',
    hint: 'Chữ lớn viền đen, nổi bật giữa khung 9:16',
  },
  {
    id: 'cinema_16_9',
    label: 'Điện Ảnh 16:9',
    hint: 'Thanh lịch sát đáy khung hình ngang',
  },
  {
    id: 'minimal',
    label: 'Tối Giản',
    hint: 'Sạch sẽ, nhẹ nhàng cho video tài liệu',
  },
];

function appendMediaNonce(url: string | null | undefined, nonce: number): string {
  if (!url) return '';
  const resolved = resolveArtifactUrl(url);
  if (!resolved || !nonce) return resolved;
  const sep = resolved.includes('?') ? '&' : '?';
  return `${resolved}${sep}v=${nonce}`;
}

export function NleFinishingPanel({
  item,
  geminiConfigured,
  onRefresh,
}: NleFinishingPanelProps): React.ReactElement {
  const pushToast = useStudioStore((s) => s.pushToast);

  const episodeId = item.episodeId;

  const hydratedShotNarration = useMemo(() => {
    const lines = item.shots
      .map((s) => (s.narrationVi || s.subtitleText || '').trim())
      .filter(Boolean);
    return lines.join('\n');
  }, [item.shots]);

  // Voiceover controls
  const [narrationText, setNarrationText] = useState(hydratedShotNarration);
  const [voiceName, setVoiceName] = useState('Kore');
  const [multiSpeaker, setMultiSpeaker] = useState(false);
  const [speaker1Name, setSpeaker1Name] = useState('Nhân vật A');
  const [speaker1Voice, setSpeaker1Voice] = useState('Kore');
  const [speaker2Name, setSpeaker2Name] = useState('Nhân vật B');
  const [speaker2Voice, setSpeaker2Voice] = useState('Charon');
  const [generatingVo, setGeneratingVo] = useState(false);
  const [uploadingVo, setUploadingVo] = useState(false);
  const [voNotice, setVoNotice] = useState('');
  const [localVoUrl, setLocalVoUrl] = useState<string | null>(item.episodeVoiceoverUrl ?? null);
  const [localVoDuration, setLocalVoDuration] = useState<number | null>(
    item.episodeVoiceoverConfig?.durationSec ?? null,
  );
  const [voNonce, setVoNonce] = useState(0);

  // BGM controls
  const [bgmPrompt, setBgmPrompt] = useState(
    'Emotional cinematic Vietnamese film score with warm strings and subtle piano pulse',
  );
  const [bgmBpm, setBgmBpm] = useState(110);
  const [bgmVolumeDb, setBgmVolumeDb] = useState<number>(item.episodeBgmVolumeDb ?? -18);
  const [duckBgm, setDuckBgm] = useState<boolean>(
    item.episodeFinishingConfig?.duckBgm ?? true,
  );
  const [generatingBgm, setGeneratingBgm] = useState(false);
  const [uploadingBgm, setUploadingBgm] = useState(false);
  const [bgmNotice, setBgmNotice] = useState('');
  const [localBgmUrl, setLocalBgmUrl] = useState<string | null>(item.episodeBgmUrl ?? null);
  const [bgmNonce, setBgmNonce] = useState(0);

  // Master Export controls
  const [resolutionTier, setResolutionTier] = useState<'360p' | '720p' | '1080p'>(
    item.episodeFinishingConfig?.resolutionTier ?? '720p',
  );
  const [crossfadeSec, setCrossfadeSec] = useState<number>(
    item.episodeFinishingConfig?.crossfadeSec ?? 0.3,
  );
  const [normalizeLoudness, setNormalizeLoudness] = useState<boolean>(
    item.episodeFinishingConfig?.normalizeLoudness ?? true,
  );
  const [burnSubtitles, setBurnSubtitles] = useState<boolean>(
    item.episodeFinishingConfig?.burnSubtitles ?? true,
  );
  const [subtitlePreset, setSubtitlePreset] = useState<SubtitlePreset>(
    item.episodeFinishingConfig?.subtitlePreset ?? 'tiktok_bold',
  );
  const [rendering, setRendering] = useState(false);
  const [renderResult, setRenderResult] = useState<RenderFinishingResponse | null>(null);
  const [previewVariant, setPreviewVariant] = useState<'burned' | 'clean'>('burned');
  const [videoNonce, setVideoNonce] = useState(0);

  // Re-sync when switching to a different episode/run
  useEffect(() => {
    setNarrationText(hydratedShotNarration);
    setLocalVoUrl(item.episodeVoiceoverUrl ?? null);
    setLocalVoDuration(item.episodeVoiceoverConfig?.durationSec ?? null);
    setLocalBgmUrl(item.episodeBgmUrl ?? null);
    setBgmVolumeDb(item.episodeBgmVolumeDb ?? item.episodeFinishingConfig?.bgmVolumeDb ?? -18);
    setDuckBgm(item.episodeFinishingConfig?.duckBgm ?? true);
    setResolutionTier(item.episodeFinishingConfig?.resolutionTier ?? '720p');
    setCrossfadeSec(item.episodeFinishingConfig?.crossfadeSec ?? 0.3);
    setNormalizeLoudness(item.episodeFinishingConfig?.normalizeLoudness ?? true);
    setBurnSubtitles(item.episodeFinishingConfig?.burnSubtitles ?? true);
    setSubtitlePreset(item.episodeFinishingConfig?.subtitlePreset ?? 'tiktok_bold');
    setVoNotice('');
    setBgmNotice('');
    setRenderResult(null);
  }, [item.runId, item.episodeId]);

  // Keep synced with server URL updates via SSE
  useEffect(() => {
    if (item.episodeVoiceoverUrl) setLocalVoUrl(item.episodeVoiceoverUrl);
  }, [item.episodeVoiceoverUrl]);

  useEffect(() => {
    if (item.episodeBgmUrl) setLocalBgmUrl(item.episodeBgmUrl);
  }, [item.episodeBgmUrl]);

  const winningClipCount = useMemo(
    () =>
      item.shots.filter(
        (s) =>
          (s.selectedTakeId && s.takes.some((t) => t.id === s.selectedTakeId)) ||
          s.takes.some((t) => t.status !== 'rejected'),
      ).length,
    [item.shots],
  );

  const handleGenerateVoiceover = async (): Promise<void> => {
    if (!episodeId) return;
    setGeneratingVo(true);
    setVoNotice('');
    try {
      const res = await api.generateEpisodeVoiceover(episodeId, {
        voiceName,
        multiSpeaker,
        speakerVoices: multiSpeaker
          ? [
              { speaker: speaker1Name.trim() || 'Nhân vật A', voiceName: speaker1Voice },
              { speaker: speaker2Name.trim() || 'Nhân vật B', voiceName: speaker2Voice },
            ]
          : undefined,
        narrationText: narrationText.trim() || undefined,
      });

      if (res.ok && res.voiceoverUrl) {
        setLocalVoUrl(res.voiceoverUrl);
        setLocalVoDuration(res.durationSec);
        setVoNonce(Date.now());
        await onRefresh();
        pushToast({
          tone: 'success',
          title: `Đã tạo Lời Dẫn Tiếng Việt (${res.modelUsed ?? 'Gemini 3.8 TTS'})`,
          description: res.durationSec
            ? `Thời lượng ${res.durationSec.toFixed(1)}s · Chi phí ước tính $${res.estimatedCostUsd.toFixed(4)}`
            : res.notice,
        });
      } else {
        setVoNotice(
          res.notice ||
            res.error ||
            'Cần nhập GEMINI_API_KEY tại /settings để tạo giọng đọc Gemini 3.8 TTS — hoặc bạn có thể tải file thu âm .wav/.mp3 từ máy.',
        );
        pushToast({
          tone: 'warning',
          title: 'Chưa thể chạy Gemini 3.8 TTS',
          description:
            res.notice ||
            'Hãy nhập GEMINI_API_KEY tại /settings hoặc dùng nút "Tải file thu âm VO (.wav/.mp3)".',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi kết nối API tạo Voiceover.';
      setVoNotice(msg);
      pushToast({
        tone: 'warning',
        title: 'Tạo Lời Dẫn Tiếng Việt chưa thành công',
        description: msg,
      });
    } finally {
      setGeneratingVo(false);
    }
  };

  const handleUploadAudio = async (kind: 'voiceover' | 'bgm', file: File): Promise<void> => {
    if (!episodeId) return;
    if (kind === 'voiceover') {
      setUploadingVo(true);
      setVoNotice('');
    } else {
      setUploadingBgm(true);
      setBgmNotice('');
    }
    try {
      const res = await api.uploadEpisodeAudio(episodeId, kind, file);
      if (kind === 'voiceover') {
        setLocalVoUrl(res.audioUrl);
        setLocalVoDuration(res.durationSec);
        setVoNonce(Date.now());
      } else {
        setLocalBgmUrl(res.audioUrl);
        setBgmNonce(Date.now());
      }
      await onRefresh();
      pushToast({
        tone: 'success',
        title:
          kind === 'voiceover'
            ? `Đã tải file thu âm VO "${file.name}"`
            : `Đã tải file nhạc nền BGM "${file.name}"`,
        description: `FFprobe xác nhận ${res.durationSec.toFixed(1)}s (${Math.round(
          res.fileSizeBytes / 1024,
        )} KB).`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: kind === 'voiceover' ? 'Tải file VO thất bại' : 'Tải file BGM thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      if (kind === 'voiceover') setUploadingVo(false);
      else setUploadingBgm(false);
    }
  };

  const handleGenerateBgm = async (): Promise<void> => {
    if (!episodeId || !bgmPrompt.trim()) return;
    setGeneratingBgm(true);
    setBgmNotice('');
    try {
      const res = await api.generateEpisodeBgm(episodeId, {
        prompt: bgmPrompt.trim(),
        bpm: bgmBpm,
      });
      if (res.ok && res.bgmUrl) {
        setLocalBgmUrl(res.bgmUrl);
        setBgmNonce(Date.now());
        await onRefresh();
        pushToast({
          tone: 'success',
          title: `Đã tạo nhạc nền Lyria 3.5 (${res.durationSec?.toFixed(1) ?? '?'}s)`,
          description: res.notice,
        });
      } else {
        setBgmNotice(
          res.notice ||
            res.error ||
            'Cần GEMINI_API_KEY hỗ trợ Lyria 3.5 — hoặc tải trực tiếp file nhạc nền .mp3/.wav từ máy.',
        );
        pushToast({
          tone: 'warning',
          title: 'Chưa thể tạo BGM bằng Lyria 3.5',
          description: res.notice || 'Bạn có thể tải file nhạc nền .mp3/.wav từ máy tính.',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi gọi Lyria 3.5 BGM.';
      setBgmNotice(msg);
      pushToast({
        tone: 'warning',
        title: 'Tạo BGM Lyria 3.5 chưa thành công',
        description: msg,
      });
    } finally {
      setGeneratingBgm(false);
    }
  };

  const handleRenderMaster = async (): Promise<void> => {
    if (!episodeId) return;
    setRendering(true);
    try {
      const res = await api.renderEpisodeFinishing(episodeId, {
        resolutionTier,
        burnSubtitles,
        subtitlePreset,
        crossfadeSec,
        normalizeLoudness,
        duckBgm,
        bgmVolumeDb,
        runId: item.runId,
      });
      setRenderResult(res);
      setVideoNonce(Date.now());
      setPreviewVariant(res.burnedMasterVideoUrl ? 'burned' : 'clean');
      await onRefresh();
      pushToast({
        tone: 'success',
        title: `FFmpeg đã xuất MasterVideo ${res.metrics.width}×${res.metrics.height} hoàn chỉnh!`,
        description: `Ghép ${res.clipCount} clip · ${res.metrics.durationSec.toFixed(1)}s${
          res.integratedLufs !== null ? ` · ${res.integratedLufs.toFixed(1)} LUFS` : ''
        }${res.burnedMasterVideoUrl ? ' · Kèm bản đốt phụ đề .ass tiếng Việt' : ''}.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Render MasterVideo FFmpeg thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setRendering(false);
    }
  };

  if (!episodeId) {
    return (
      <div className="rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/90 p-5 text-[15px] text-[#C2410C]">
        Phiên chạy này chưa gắn với Tập phim (`episodeId`) cụ thể nên chưa thể chạy Hậu Kỳ NLE.
      </div>
    );
  }

  const cleanMasterUrl = renderResult?.masterVideoUrl || item.episodeMasterVideoUrl || null;
  const burnedMasterUrl =
    renderResult?.burnedMasterVideoUrl || item.episodeBurnedMasterVideoUrl || null;
  const srtUrl = renderResult?.srtUrl || item.episodeSrtUrl || null;
  const assUrl = renderResult?.assUrl || item.episodeSubtitlesAssUrl || null;
  const activePlayerUrl =
    previewVariant === 'burned' && burnedMasterUrl
      ? appendMediaNonce(burnedMasterUrl, videoNonce)
      : appendMediaNonce(cleanMasterUrl, videoNonce);

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
            <Film className="h-5 w-5" />
          </div>
          <div>
            <h3 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A]">
              Phòng Hậu Kỳ NLE · Giọng Đọc Tiếng Việt, BGM Ducking &amp; Đốt Phụ Đề (.ass)
            </h3>
            <p className="mt-0.5 text-[14px] text-[#475569]">
              Hoàn thiện MasterVideo HD/Full HD ngay trên máy bằng FFmpeg 9.0.2 — không cần xuất sang CapCut hay ElevenLabs.
            </p>
          </div>
        </div>

        <span
          className={`rounded-[6px] border px-3 py-1 font-mono text-[13px] font-bold tabular-nums ${
            winningClipCount > 0
              ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
              : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
          }`}
        >
          {winningClipCount}/{item.shots.length} clip sẵn sàng ghép Master
        </span>
      </div>

      {/* 1. VOICEOVER (Lời dẫn Tiếng Việt) */}
      <div className="space-y-4 rounded-[12px] border border-[#E2E8F0] bg-white/95 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
              <Mic className="h-4 w-4" />
            </div>
            <div>
              <div className="font-display text-[16px] font-bold text-[#0F172A]">
                1. Lời Dẫn Tiếng Việt (Voiceover)
              </div>
              <div className="text-[13.5px] text-[#475569]">
                Tạo bằng Gemini 3.8 TTS hoặc tải file thu âm cục bộ (.wav / .mp3 / .m4a)
              </div>
            </div>
          </div>

          <div className="inline-flex rounded-[8px] border border-[#E2E8F0] bg-[#F1F5F9] p-1">
            <button
              type="button"
              onClick={() => setMultiSpeaker(false)}
              className={`min-h-[34px] cursor-pointer rounded-[6px] px-3 py-1 text-[13.5px] font-bold transition-colors ${
                !multiSpeaker
                  ? 'bg-[#FF5A1F] text-white'
                  : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
              }`}
            >
              1 Giọng Kể Chuyện
            </button>
            <button
              type="button"
              onClick={() => setMultiSpeaker(true)}
              className={`min-h-[34px] cursor-pointer rounded-[6px] px-3 py-1 text-[13.5px] font-bold transition-colors ${
                multiSpeaker
                  ? 'bg-[#FF5A1F] text-white'
                  : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
              }`}
            >
              2 Nhân Vật Đối Thoại Drama
            </button>
          </div>
        </div>

        {/* Voice Pickers */}
        {!multiSpeaker ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                Chọn giọng đọc Gemini 3.8 TTS
              </label>
              <select
                value={voiceName}
                onChange={(e) => setVoiceName(e.target.value)}
                className="input-control min-h-[40px] w-full text-[14px] font-semibold"
              >
                {VOICE_OPTIONS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end justify-end">
              <button
                type="button"
                onClick={() => setNarrationText(hydratedShotNarration)}
                className="btn-secondary min-h-[40px] px-3.5 py-1.5 text-[13.5px]"
              >
                <RefreshCw className="h-4 w-4 text-[#EA580C]" />
                <span>Đồng bộ lời dẫn từ {item.shots.length} Shot</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/65 p-3.5 sm:grid-cols-2">
            <div className="space-y-2">
              <label className="block text-[13.5px] font-bold text-[#C2410C]">
                Nhân vật 1 (Speaker 1)
              </label>
              <input
                type="text"
                value={speaker1Name}
                onChange={(e) => setSpeaker1Name(e.target.value)}
                placeholder="Tên nhân vật 1..."
                className="input-control min-h-[38px] w-full bg-white text-[14px]"
              />
              <select
                value={speaker1Voice}
                onChange={(e) => setSpeaker1Voice(e.target.value)}
                className="input-control min-h-[38px] w-full bg-white text-[14px]"
              >
                {VOICE_OPTIONS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <label className="block text-[13.5px] font-bold text-[#C2410C]">
                Nhân vật 2 (Speaker 2)
              </label>
              <input
                type="text"
                value={speaker2Name}
                onChange={(e) => setSpeaker2Name(e.target.value)}
                placeholder="Tên nhân vật 2..."
                className="input-control min-h-[38px] w-full bg-white text-[14px]"
              />
              <select
                value={speaker2Voice}
                onChange={(e) => setSpeaker2Voice(e.target.value)}
                className="input-control min-h-[38px] w-full bg-white text-[14px]"
              >
                {VOICE_OPTIONS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-[14px] font-semibold text-[#0F172A]">
            Kịch bản lời dẫn tiếng Việt{' '}
            {multiSpeaker
              ? `(gõ dạng "${speaker1Name}: ... / ${speaker2Name}: ...")`
              : '(tự gom từ narrationVi của từng Shot)'}
          </label>
          <textarea
            rows={4}
            value={narrationText}
            onChange={(e) => setNarrationText(e.target.value)}
            placeholder="Nhập lời dẫn tiếng Việt để Gemini 3.8 TTS đọc truyền cảm..."
            className="input-control w-full px-3.5 py-2.5 text-[14.5px] leading-relaxed"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={generatingVo}
            onClick={() => void handleGenerateVoiceover()}
            className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
          >
            {generatingVo ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            <span>
              {generatingVo
                ? 'Đang tổng hợp giọng đọc WAV...'
                : 'Tạo Lời Dẫn Tiếng Việt (Gemini 3.8 TTS)'}
            </span>
          </button>

          <label className="btn-secondary min-h-[42px] shrink-0 cursor-pointer whitespace-nowrap px-4 py-2 text-[14.5px]">
            <Upload className="h-4 w-4 text-[#EA580C]" />
            <span>
              {uploadingVo ? 'Đang tải file VO...' : 'Tải file thu âm VO (.wav/.mp3)'}
            </span>
            <input
              type="file"
              accept="audio/wav,audio/mpeg,audio/mp3,audio/mp4,audio/ogg,.wav,.mp3,.m4a,.ogg"
              disabled={uploadingVo}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUploadAudio('voiceover', file);
                e.target.value = '';
              }}
            />
          </label>

          {!geminiConfigured && (
            <button
              type="button"
              onClick={() => navigateTo('/settings')}
              className="btn-ghost min-h-[38px] px-3 py-1.5 text-[13.5px] text-[#C2410C]"
            >
              <Settings className="h-4 w-4" />
              <span>Chưa có GEMINI_API_KEY (Cài tại /settings)</span>
            </button>
          )}
        </div>

        {voNotice && (
          <div className="flex items-start gap-2.5 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-2.5 text-[14px] text-[#C2410C]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EA580C]" />
            <span>{voNotice}</span>
          </div>
        )}

        {localVoUrl && (
          <div className="space-y-2 rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5]/70 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[14px]">
              <span className="flex items-center gap-2 font-bold text-[#047857]">
                <Volume2 className="h-4 w-4" />
                <span>
                  Track Voiceover đã sẵn sàng
                  {localVoDuration ? ` (${localVoDuration.toFixed(1)}s)` : ''}
                </span>
              </span>
              <a
                href={resolveArtifactUrl(localVoUrl)}
                download
                className="font-mono text-[13.5px] font-bold text-[#047857] hover:underline"
              >
                Tải file VO
              </a>
            </div>
            <audio
              key={appendMediaNonce(localVoUrl, voNonce)}
              src={appendMediaNonce(localVoUrl, voNonce)}
              controls
              className="w-full"
            />
          </div>
        )}
      </div>

      {/* 2. BGM (Nhạc nền) + Volume dB + Sidechain Ducking */}
      <div className="space-y-4 rounded-[12px] border border-[#E2E8F0] bg-white/95 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] border border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]">
              <Music className="h-4 w-4" />
            </div>
            <div>
              <div className="font-display text-[16px] font-bold text-[#0F172A]">
                2. Nhạc Nền (BGM) &amp; Tự Động Nén Nhạc (Sidechain Ducking)
              </div>
              <div className="text-[13.5px] text-[#475569]">
                Tải nhạc nền MP3/WAV hoặc tạo nhạc bằng Lyria 3.5 — tự động hạ nhỏ nhạc khi có giọng nói
              </div>
            </div>
          </div>

          <label className="btn-secondary min-h-[40px] shrink-0 cursor-pointer whitespace-nowrap px-4 py-1.5 text-[14px]">
            <Upload className="h-4 w-4 text-[#0369A1]" />
            <span>
              {uploadingBgm ? 'Đang tải BGM...' : 'Tải file nhạc nền (.mp3/.wav)'}
            </span>
            <input
              type="file"
              accept="audio/mpeg,audio/mp3,audio/wav,audio/mp4,audio/ogg,.mp3,.wav,.m4a,.ogg"
              disabled={uploadingBgm}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUploadAudio('bgm', file);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        {/* Optional Lyria 3.5 Generator Row */}
        <div className="grid grid-cols-1 gap-3 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 md:grid-cols-12">
          <div className="md:col-span-7">
            <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
              Mô tả nhạc nền (Tùy chọn tạo bằng Lyria 3.5)
            </label>
            <input
              type="text"
              value={bgmPrompt}
              onChange={(e) => setBgmPrompt(e.target.value)}
              placeholder="VD: Emotional Vietnamese cinematic piano and warm strings..."
              className="input-control min-h-[40px] w-full bg-white text-[14px]"
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">BPM</label>
            <input
              type="number"
              min={60}
              max={200}
              value={bgmBpm}
              onChange={(e) => setBgmBpm(Math.min(200, Math.max(60, Number(e.target.value) || 110)))}
              className="input-control min-h-[40px] w-full bg-white font-mono text-[14px] tabular-nums"
            />
          </div>
          <div className="flex items-end md:col-span-3">
            <button
              type="button"
              disabled={generatingBgm || !bgmPrompt.trim()}
              onClick={() => void handleGenerateBgm()}
              className="btn-secondary min-h-[40px] w-full whitespace-nowrap px-3.5 py-1.5 text-[14px]"
            >
              <Sparkles className={`h-4 w-4 text-[#EA580C] ${generatingBgm ? 'animate-spin' : ''}`} />
              <span>{generatingBgm ? 'Đang tạo...' : 'Tạo BGM Lyria 3.5'}</span>
            </button>
          </div>
        </div>

        {bgmNotice && (
          <div className="flex items-start gap-2.5 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-2.5 text-[14px] text-[#C2410C]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EA580C]" />
            <span>{bgmNotice}</span>
          </div>
        )}

        {localBgmUrl && (
          <div className="space-y-2 rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF]/75 p-3.5">
            <div className="flex items-center justify-between gap-2 text-[14px]">
              <span className="flex items-center gap-2 font-bold text-[#0369A1]">
                <Music className="h-4 w-4" />
                <span>Track Nhạc Nền BGM đã nạp</span>
              </span>
              <a
                href={resolveArtifactUrl(localBgmUrl)}
                download
                className="font-mono text-[13.5px] font-bold text-[#0369A1] hover:underline"
              >
                Tải file BGM
              </a>
            </div>
            <audio
              key={appendMediaNonce(localBgmUrl, bgmNonce)}
              src={appendMediaNonce(localBgmUrl, bgmNonce)}
              controls
              className="w-full"
            />
          </div>
        )}

        {/* Volume dB Slider + Sidechain Ducking Toggle */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
            <div className="flex items-center justify-between text-[14px] font-semibold text-[#0F172A]">
              <span>Âm lượng Nhạc nền (BGM Volume)</span>
              <span className="font-mono font-bold text-[#C2410C] tabular-nums">
                {bgmVolumeDb} dB
              </span>
            </div>
            <input
              type="range"
              min={-24}
              max={-6}
              step={1}
              value={bgmVolumeDb}
              onChange={(e) => setBgmVolumeDb(Number(e.target.value))}
              className="range-orange mt-2.5 w-full"
            />
            <div className="mt-1 flex justify-between font-mono text-[13px] text-[#64748B] tabular-nums">
              <span>-24 dB (Êm)</span>
              <span>-18 dB (Chuẩn)</span>
              <span>-6 dB (Mạnh)</span>
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
            <div>
              <div className="text-[14.5px] font-bold text-[#0F172A]">
                Tự động nén nhạc nền khi có giọng nói (Sidechain Ducking)
              </div>
              <div className="mt-0.5 text-[13.5px] text-[#475569]">
                FFmpeg <code className="font-mono font-semibold">sidechaincompress</code> giữ lời dẫn tiếng Việt luôn rõ nét
              </div>
            </div>
            <input
              type="checkbox"
              checked={duckBgm}
              onChange={(e) => setDuckBgm(e.target.checked)}
              className="h-5 w-5 shrink-0 rounded-[4px] accent-[#FF5A1F]"
            />
          </label>
        </div>
      </div>

      {/* 3. MASTER EXPORT CONTROLS (FFmpeg 9.0.2) */}
      <div className="space-y-4 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/70 p-5">
        <div className="flex items-center gap-2.5">
          <Sliders className="h-5 w-5 text-[#EA580C]" />
          <div className="font-display text-[16.5px] font-bold text-[#0F172A]">
            3. Cấu Hình Xuất MasterVideo Hoàn Chỉnh (FFmpeg Local)
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Resolution */}
          <div className="space-y-2 rounded-[10px] border border-[#E2E8F0] bg-white p-4">
            <div className="text-[14px] font-bold text-[#0F172A]">Độ phân giải đầu ra</div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: '720p', label: '720p HD' },
                  { id: '1080p', label: '1080p Full HD' },
                  { id: '360p', label: '360p Nháp' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setResolutionTier(opt.id)}
                  className={`min-h-[40px] cursor-pointer rounded-[8px] border px-2.5 py-1.5 font-mono text-[13.5px] font-bold transition-colors ${
                    resolutionTier === opt.id
                      ? 'border-[#EA580C] bg-[#FF5A1F] text-white'
                      : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#FDBA74] hover:text-[#C2410C]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Crossfade */}
          <div className="space-y-2 rounded-[10px] border border-[#E2E8F0] bg-white p-4">
            <div className="text-[14px] font-bold text-[#0F172A]">
              Chuyển cảnh mượt giữa các Shot (Crossfade)
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                { val: 0, label: '0s (Cắt thẳng)' },
                { val: 0.3, label: '0.3s Mượt' },
                { val: 0.5, label: '0.5s Điện ảnh' },
              ].map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  onClick={() => setCrossfadeSec(opt.val)}
                  className={`min-h-[40px] cursor-pointer rounded-[8px] border px-2.5 py-1.5 font-mono text-[13.5px] font-bold transition-colors ${
                    Math.abs(crossfadeSec - opt.val) < 0.01
                      ? 'border-[#EA580C] bg-[#FF5A1F] text-white'
                      : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#FDBA74] hover:text-[#C2410C]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Loudnorm & Burn Vietnamese ASS Subtitles */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-[10px] border border-[#E2E8F0] bg-white p-4">
            <div>
              <div className="text-[14.5px] font-bold text-[#0F172A]">
                Chuẩn hóa âm lượng -14 LUFS (Loudnorm)
              </div>
              <div className="mt-0.5 text-[13.5px] text-[#475569]">
                Đạt chuẩn âm lượng YouTube Shorts &amp; TikTok, không vỡ tiếng
              </div>
            </div>
            <input
              type="checkbox"
              checked={normalizeLoudness}
              onChange={(e) => setNormalizeLoudness(e.target.checked)}
              className="h-5 w-5 shrink-0 rounded-[4px] accent-[#FF5A1F]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-[10px] border border-[#E2E8F0] bg-white p-4">
            <div>
              <div className="flex items-center gap-1.5 text-[14.5px] font-bold text-[#0F172A]">
                <Subtitles className="h-4 w-4 text-[#EA580C]" />
                <span>Đốt phụ đề Tiếng Việt (.ass) trực tiếp lên Video</span>
              </div>
              <div className="mt-0.5 text-[13.5px] text-[#475569]">
                UTF-8 NFC chuẩn dấu tiếng Việt (Segoe UI · libass), vẫn giữ kèm bản sạch
              </div>
            </div>
            <input
              type="checkbox"
              checked={burnSubtitles}
              onChange={(e) => setBurnSubtitles(e.target.checked)}
              className="h-5 w-5 shrink-0 rounded-[4px] accent-[#FF5A1F]"
            />
          </label>
        </div>

        {burnSubtitles && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {SUBTITLE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => setSubtitlePreset(preset.id)}
                className={`cursor-pointer rounded-[10px] border p-3 text-left transition-all ${
                  subtitlePreset === preset.id
                    ? 'border-[#FF5A1F] bg-white shadow-xs ring-1 ring-[#FF5A1F]/25'
                    : 'border-[#E2E8F0] bg-white/80 hover:border-[#FDBA74]'
                }`}
              >
                <div className="text-[14.5px] font-bold text-[#0F172A]">{preset.label}</div>
                <div className="mt-0.5 text-[13px] text-[#475569]">{preset.hint}</div>
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <span className="text-[14px] text-[#475569]">
            Xuất đồng thời <strong>MasterVideo.mp4 (Sạch)</strong>
            {burnSubtitles ? ' + Bản Đốt Phụ Đề (.ass)' : ''} + file <strong>.srt / .ass</strong>.
          </span>
          <button
            type="button"
            disabled={rendering || winningClipCount === 0}
            onClick={() => void handleRenderMaster()}
            className="btn-primary min-h-[46px] shrink-0 whitespace-nowrap px-6 py-2.5 text-[15px] font-bold"
          >
            {rendering ? (
              <RefreshCw className="h-5 w-5 animate-spin" />
            ) : (
              <Film className="h-5 w-5" />
            )}
            <span>
              {rendering
                ? 'FFmpeg đang ghép & trộn âm thanh...'
                : 'Render MasterVideo Hoàn Chỉnh (FFmpeg)'}
            </span>
          </button>
        </div>
      </div>

      {/* 4. RENDERED MASTER OUTPUT PLAYBACK & DOWNLOADS */}
      {(cleanMasterUrl || burnedMasterUrl) && (
        <div className="space-y-4 rounded-[12px] border border-[#A7F3D0] bg-[#ECFDF5]/60 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-display text-lg font-bold text-[#047857]">
              <CheckCircle2 className="h-5 w-5" />
              <span>MasterVideo Hoàn Chỉnh Đã Sẵn Sàng!</span>
            </div>

            {cleanMasterUrl && burnedMasterUrl && (
              <div className="inline-flex rounded-[8px] border border-[#A7F3D0] bg-white p-1">
                <button
                  type="button"
                  onClick={() => setPreviewVariant('burned')}
                  className={`min-h-[34px] cursor-pointer rounded-[6px] px-3 py-1 text-[13.5px] font-bold ${
                    previewVariant === 'burned'
                      ? 'bg-[#FF5A1F] text-white'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  Bản Đốt Phụ Đề (.ass)
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewVariant('clean')}
                  className={`min-h-[34px] cursor-pointer rounded-[6px] px-3 py-1 text-[13.5px] font-bold ${
                    previewVariant === 'clean'
                      ? 'bg-[#FF5A1F] text-white'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  Bản Sạch (Clean MP4)
                </button>
              </div>
            )}
          </div>

          {activePlayerUrl && (
            <video
              key={activePlayerUrl}
              src={activePlayerUrl}
              controls
              className="h-72 w-full rounded-[12px] border border-[#E2E8F0] bg-[#0F172A] object-contain shadow-sm"
            />
          )}

          {/* ffprobe specs strip when fresh render result is present */}
          {renderResult?.metrics && (
            <div className="grid grid-cols-2 gap-3 font-mono tabular-nums sm:grid-cols-5">
              <div className="rounded-[9px] border border-[#E2E8F0] bg-white p-3">
                <span className="block text-[13px] font-semibold text-[#475569]">PHÂN GIẢI</span>
                <span className="mt-0.5 block text-[15px] font-bold text-[#047857]">
                  {renderResult.metrics.width}×{renderResult.metrics.height}
                </span>
              </div>
              <div className="rounded-[9px] border border-[#E2E8F0] bg-white p-3">
                <span className="block text-[13px] font-semibold text-[#475569]">THỜI LƯỢNG</span>
                <span className="mt-0.5 block text-[15px] font-bold text-[#0369A1]">
                  {renderResult.metrics.durationSec.toFixed(2)}s
                </span>
              </div>
              <div className="rounded-[9px] border border-[#E2E8F0] bg-white p-3">
                <span className="block text-[13px] font-semibold text-[#475569]">SỐ CLIP</span>
                <span className="mt-0.5 block text-[15px] font-bold text-[#0F172A]">
                  {renderResult.clipCount} clip
                  {renderResult.crossfadeApplied ? ' · xfade' : ''}
                </span>
              </div>
              <div className="rounded-[9px] border border-[#E2E8F0] bg-white p-3">
                <span className="block text-[13px] font-semibold text-[#475569]">ÂM LƯỢNG</span>
                <span className="mt-0.5 block text-[15px] font-bold text-[#C2410C]">
                  {renderResult.integratedLufs !== null
                    ? `${renderResult.integratedLufs.toFixed(1)} LUFS`
                    : renderResult.metrics.hasAudio
                      ? 'Có audio'
                      : 'Im lặng'}
                </span>
              </div>
              <div className="rounded-[9px] border border-[#E2E8F0] bg-white p-3">
                <span className="block text-[13px] font-semibold text-[#475569]">DUNG LƯỢNG</span>
                <span className="mt-0.5 block text-[15px] font-bold text-[#0F172A]">
                  {(renderResult.metrics.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB
                </span>
              </div>
            </div>
          )}

          {/* Download Links Row */}
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {burnedMasterUrl && (
              <a
                href={resolveArtifactUrl(burnedMasterUrl)}
                download
                className="btn-primary min-h-[40px] px-4 py-1.5 text-[14px]"
              >
                <Download className="h-4 w-4" />
                <span>Tải MP4 Đốt Phụ Đề</span>
              </a>
            )}
            {cleanMasterUrl && (
              <a
                href={resolveArtifactUrl(cleanMasterUrl)}
                download
                className="btn-secondary min-h-[40px] px-4 py-1.5 text-[14px]"
              >
                <Download className="h-4 w-4 text-[#EA580C]" />
                <span>Tải MP4 Sạch (Clean)</span>
              </a>
            )}
            {srtUrl && (
              <a
                href={resolveArtifactUrl(srtUrl)}
                download
                className="btn-secondary min-h-[40px] px-3.5 py-1.5 font-mono text-[13.5px]"
              >
                <FileText className="h-4 w-4 text-[#0369A1]" />
                <span>Tải .srt</span>
              </a>
            )}
            {assUrl && (
              <a
                href={resolveArtifactUrl(assUrl)}
                download
                className="btn-secondary min-h-[40px] px-3.5 py-1.5 font-mono text-[13.5px]"
              >
                <Subtitles className="h-4 w-4 text-[#047857]" />
                <span>Tải .ass</span>
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
