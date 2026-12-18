import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  Film,
  Mic,
  Music,
  RefreshCw,
  Settings,
  Sparkles,
  Subtitles,
  Upload,
  Volume2,
} from 'lucide-react';
import type {
  BridgeQueueItem,
  FreeVietnameseVoiceProfile,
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
  { id: 'Kore', label: 'Kore — Nữ rõ ràng' },
  { id: 'Zephyr', label: 'Zephyr — Trẻ trung' },
  { id: 'Puck', label: 'Puck — Nam tự nhiên' },
  { id: 'Charon', label: 'Charon — Nam trầm điện ảnh' },
  { id: 'Aoede', label: 'Aoede — Nữ ấm áp' },
  { id: 'Fenrir', label: 'Fenrir — Nam mạnh mẽ' },
];

const FREE_VI_VOICE_OPTIONS: Array<{ id: FreeVietnameseVoiceProfile; label: string }> = [
  { id: 'narrator', label: 'Người kể ấm áp (mặc định)' },
  { id: 'mascot_mochi', label: 'Mochi — Cún hoạt hình dễ thương' },
  { id: 'boy_nam', label: 'Bé Nam — Cậu bé năng động' },
  { id: 'deep_male', label: 'Nam trầm điện ảnh' },
];

const SUBTITLE_PRESETS: Array<{ id: SubtitlePreset; label: string }> = [
  { id: 'tiktok_bold', label: 'TikTok Nổi Bật' },
  { id: 'cinema_16_9', label: 'Điện Ảnh 16:9' },
  { id: 'minimal', label: 'Tối Giản' },
];

function appendMediaNonce(url: string | null | undefined, nonce: number): string {
  if (!url) return '';
  const resolved = resolveArtifactUrl(url);
  if (!resolved || !nonce) return resolved;
  return `${resolved}${resolved.includes('?') ? '&' : '?'}v=${nonce}`;
}

export function NleFinishingPanel({
  item,
  geminiConfigured,
  onRefresh,
}: NleFinishingPanelProps): React.ReactElement {
  const pushToast = useStudioStore((s) => s.pushToast);
  const episodeId = item.episodeId;

  const hydratedShotNarration = useMemo(
    () => item.shots.map((s) => (s.narrationVi || s.subtitleText || '').trim()).filter(Boolean).join('\n'),
    [item.shots],
  );

  // Voiceover
  const [narrationText, setNarrationText] = useState(hydratedShotNarration);
  const [voiceName, setVoiceName] = useState('Kore');
  const [multiSpeaker, setMultiSpeaker] = useState(false);
  const [speaker1Name, setSpeaker1Name] = useState('Nhân vật A');
  const [speaker1Voice, setSpeaker1Voice] = useState('Kore');
  const [speaker2Name, setSpeaker2Name] = useState('Nhân vật B');
  const [speaker2Voice, setSpeaker2Voice] = useState('Charon');
  const [generatingVo, setGeneratingVo] = useState(false);
  const [generatingFreeVo, setGeneratingFreeVo] = useState(false);
  const [freeVoiceProfile, setFreeVoiceProfile] = useState<FreeVietnameseVoiceProfile>('narrator');
  const [freeMultiChar, setFreeMultiChar] = useState(true);
  const [freeSyncShotDurations, setFreeSyncShotDurations] = useState(true);
  const [uploadingVo, setUploadingVo] = useState(false);
  const [voNotice, setVoNotice] = useState('');
  const [localVoUrl, setLocalVoUrl] = useState<string | null>(item.episodeVoiceoverUrl ?? null);
  const [localVoDuration, setLocalVoDuration] = useState<number | null>(
    item.episodeVoiceoverConfig?.durationSec ?? null,
  );
  const [voNonce, setVoNonce] = useState(0);

  // BGM (Lyria AI collapsed by default)
  const [showLyriaBgm, setShowLyriaBgm] = useState(false);
  const [bgmPrompt, setBgmPrompt] = useState(
    'Emotional cinematic Vietnamese film score with warm strings and subtle piano pulse',
  );
  const [bgmBpm, setBgmBpm] = useState(110);
  const [bgmVolumeDb, setBgmVolumeDb] = useState<number>(item.episodeBgmVolumeDb ?? -18);
  const [duckBgm, setDuckBgm] = useState<boolean>(item.episodeFinishingConfig?.duckBgm ?? true);
  const [generatingBgm, setGeneratingBgm] = useState(false);
  const [uploadingBgm, setUploadingBgm] = useState(false);
  const [bgmNotice, setBgmNotice] = useState('');
  const [localBgmUrl, setLocalBgmUrl] = useState<string | null>(item.episodeBgmUrl ?? null);
  const [bgmNonce, setBgmNonce] = useState(0);

  // Render Master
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

  const handleGenerateFreeVoiceover = async (): Promise<void> => {
    if (!episodeId) return;
    setGeneratingFreeVo(true);
    setVoNotice('');
    try {
      const res = await api.generateEpisodeFreeVoiceover(episodeId, {
        defaultVoiceProfile: freeVoiceProfile,
        multiCharacterAutoDetect: freeMultiChar,
        syncShotDurations: freeSyncShotDurations,
        pauseBetweenShotsSec: 0.35,
      });
      if (res.ok && res.voiceoverUrl) {
        setLocalVoUrl(res.voiceoverUrl);
        setLocalVoDuration(res.totalDurationSec);
        setVoNonce(Date.now());
        setCrossfadeSec(0.25);
        await onRefresh();
        pushToast({
          tone: 'success',
          title: `Đã tạo giọng tiếng Việt miễn phí ($0 · ${res.totalDurationSec.toFixed(1)}s · ${res.shotCount} cảnh)!`,
          description: res.syncedShotDurations
            ? 'Đã tự động đồng bộ thời lượng từng cảnh theo giọng đọc thật.'
            : undefined,
        });
      }
    } catch (err) {
      setVoNotice(err instanceof Error ? err.message : 'Lỗi tạo giọng tiếng Việt miễn phí.');
    } finally {
      setGeneratingFreeVo(false);
    }
  };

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
        pushToast({ tone: 'success', title: `Đã tạo Lời Dẫn Tiếng Việt (${res.modelUsed ?? 'Gemini TTS'})` });
      } else {
        setVoNotice(res.notice || res.error || 'Cần GEMINI_API_KEY tại /settings hoặc tải file thu âm từ máy.');
      }
    } catch (err) {
      setVoNotice(err instanceof Error ? err.message : 'Lỗi gọi API tạo Voiceover.');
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
      pushToast({ tone: 'success', title: `Đã tải ${kind === 'voiceover' ? 'VO' : 'BGM'} "${file.name}"` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Tải file âm thanh thất bại', description: err instanceof Error ? err.message : '' });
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
      const res = await api.generateEpisodeBgm(episodeId, { prompt: bgmPrompt.trim(), bpm: bgmBpm });
      if (res.ok && res.bgmUrl) {
        setLocalBgmUrl(res.bgmUrl);
        setBgmNonce(Date.now());
        await onRefresh();
        pushToast({ tone: 'success', title: 'Đã tạo nhạc nền Lyria 3.5' });
      } else {
        setBgmNotice(res.notice || res.error || 'Cần GEMINI_API_KEY hỗ trợ Lyria 3.5 — hoặc tải file .mp3/.wav.');
      }
    } catch (err) {
      setBgmNotice(err instanceof Error ? err.message : 'Lỗi gọi Lyria 3.5.');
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
        title: `Đã xuất MasterVideo ${res.metrics.width}×${res.metrics.height} (${res.metrics.durationSec.toFixed(1)}s)!`,
      });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Render MasterVideo thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setRendering(false);
    }
  };

  if (!episodeId) {
    return (
      <div className="rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/90 p-5 text-[14.5px] text-[#C2410C]">
        Phiên chạy này chưa gắn Tập phim (`episodeId`).
      </div>
    );
  }

  const cleanMasterUrl = renderResult?.masterVideoUrl || item.episodeMasterVideoUrl || null;
  const burnedMasterUrl = renderResult?.burnedMasterVideoUrl || item.episodeBurnedMasterVideoUrl || null;
  const srtUrl = renderResult?.srtUrl || item.episodeSrtUrl || null;
  const assUrl = renderResult?.assUrl || item.episodeSubtitlesAssUrl || null;
  const activePlayerUrl =
    previewVariant === 'burned' && burnedMasterUrl
      ? appendMediaNonce(burnedMasterUrl, videoNonce)
      : appendMediaNonce(cleanMasterUrl, videoNonce);

  return (
    <div className="space-y-4">
      {/* 1. Vietnamese Voiceover */}
      <div className="space-y-3 rounded-[12px] border border-[#E2E8F0] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-display text-[15.5px] font-bold text-[#0F172A]">
            <Mic className="h-4 w-4 text-[#EA580C]" />
            <span>1. Lời Dẫn Tiếng Việt (Voiceover)</span>
          </div>
          <div className="inline-flex rounded-[8px] border border-[#E2E8F0] bg-[#F1F5F9] p-0.5">
            <button type="button" onClick={() => setMultiSpeaker(false)} className={`min-h-[32px] cursor-pointer rounded-[6px] px-2.5 text-[13px] font-bold ${!multiSpeaker ? 'bg-[#FF5A1F] text-white' : 'text-[#475569]'}`}>
              1 Giọng
            </button>
            <button type="button" onClick={() => setMultiSpeaker(true)} className={`min-h-[32px] cursor-pointer rounded-[6px] px-2.5 text-[13px] font-bold ${multiSpeaker ? 'bg-[#FF5A1F] text-white' : 'text-[#475569]'}`}>
              2 Nhân Vật
            </button>
          </div>
        </div>

        {!multiSpeaker ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <select value={voiceName} onChange={(e) => setVoiceName(e.target.value)} className="input-control min-h-[38px] min-w-[210px] flex-1 text-sm font-semibold">
              {VOICE_OPTIONS.map((v) => (
                <option key={v.id} value={v.id}>{v.label}</option>
              ))}
            </select>
            <button type="button" onClick={() => setNarrationText(hydratedShotNarration)} className="btn-secondary min-h-[38px] px-3 py-1.5 text-[13.5px]">
              <RefreshCw className="h-3.5 w-3.5 text-[#EA580C]" /> Gom từ {item.shots.length} Shot
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 rounded-[9px] border border-[#FED7AA] bg-[#FFF7ED]/60 p-3 sm:grid-cols-2">
            <div className="flex gap-2">
              <input type="text" value={speaker1Name} onChange={(e) => setSpeaker1Name(e.target.value)} className="input-control min-h-[36px] flex-1 bg-white text-sm" />
              <select value={speaker1Voice} onChange={(e) => setSpeaker1Voice(e.target.value)} className="input-control min-h-[36px] bg-white text-[13.5px]">
                {VOICE_OPTIONS.map((v) => <option key={v.id} value={v.id}>{v.id}</option>)}
              </select>
            </div>
            <div className="flex gap-2">
              <input type="text" value={speaker2Name} onChange={(e) => setSpeaker2Name(e.target.value)} className="input-control min-h-[36px] flex-1 bg-white text-sm" />
              <select value={speaker2Voice} onChange={(e) => setSpeaker2Voice(e.target.value)} className="input-control min-h-[36px] bg-white text-[13.5px]">
                {VOICE_OPTIONS.map((v) => <option key={v.id} value={v.id}>{v.id}</option>)}
              </select>
            </div>
          </div>
        )}

        <textarea
          rows={3}
          value={narrationText}
          onChange={(e) => setNarrationText(e.target.value)}
          placeholder="Nhập lời dẫn tiếng Việt để tạo Gemini TTS..."
          className="input-control w-full px-3 py-2 text-sm leading-relaxed"
        />

        {/* Free $0 Multi-Character Vietnamese Neural TTS Bar */}
        <div className="space-y-2.5 rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5]/75 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[14px] font-bold text-[#047857]">
              Giọng Đọc Tiếng Việt Miễn Phí ($0 · Không cần API Key)
            </span>
            <span className="rounded-md border border-[#A7F3D0] bg-white px-2 py-0.5 font-mono text-[13px] font-bold text-[#047857]">
              {item.shots.length} cảnh
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={freeVoiceProfile}
              onChange={(e) => setFreeVoiceProfile(e.target.value as FreeVietnameseVoiceProfile)}
              className="input-control min-h-[38px] min-w-[220px] flex-1 bg-white text-sm font-semibold"
            >
              {FREE_VI_VOICE_OPTIONS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={generatingFreeVo}
              onClick={() => void handleGenerateFreeVoiceover()}
              className="btn-primary min-h-[40px] px-4 py-1.5 text-sm font-bold"
            >
              {generatingFreeVo ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Volume2 className="h-4 w-4" />}
              <span>{generatingFreeVo ? 'Đang tạo giọng Việt...' : 'Tạo Giọng Việt Miễn Phí ($0 · Khớp Cảnh)'}</span>
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[13.5px] font-medium text-[#065F46]">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={freeMultiChar}
                onChange={(e) => setFreeMultiChar(e.target.checked)}
                className="h-4 w-4 accent-[#059669]"
              />
              <span>Tự phân giọng đa nhân vật ([Mochi]/[Bé Nam]/[Người kể])</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={freeSyncShotDurations}
                onChange={(e) => setFreeSyncShotDurations(e.target.checked)}
                className="h-4 w-4 accent-[#059669]"
              />
              <span>Tự khớp thời lượng cảnh theo giọng đọc</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" disabled={generatingVo} onClick={() => void handleGenerateVoiceover()} className="btn-secondary min-h-[40px] px-4 py-1.5 text-sm">
            {generatingVo ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4 text-[#EA580C]" />}
            <span>{generatingVo ? 'Đang tạo WAV...' : 'Tạo Giọng Đọc (Gemini TTS)'}</span>
          </button>

          <label className="btn-secondary min-h-[40px] cursor-pointer px-3.5 py-1.5 text-sm">
            <Upload className="h-4 w-4 text-[#EA580C]" />
            <span>{uploadingVo ? 'Đang tải...' : 'Tải file VO (.wav/.mp3)'}</span>
            <input
              type="file"
              accept="audio/wav,audio/mpeg,audio/mp3,audio/mp4,audio/ogg,.wav,.mp3,.m4a,.ogg"
              disabled={uploadingVo}
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUploadAudio('voiceover', f);
                e.target.value = '';
              }}
            />
          </label>

          {!geminiConfigured && (
            <button type="button" onClick={() => navigateTo('/settings')} className="btn-ghost min-h-[36px] px-2.5 text-[13px] text-[#C2410C]">
              <Settings className="h-3.5 w-3.5" /> Thêm Gemini Key
            </button>
          )}
        </div>

        {voNotice && (
          <div className="flex items-start gap-2 rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-2 text-[13.5px] text-[#C2410C]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{voNotice}</span>
          </div>
        )}

        {localVoUrl && (
          <div className="space-y-1.5 rounded-[9px] border border-[#A7F3D0] bg-[#ECFDF5]/70 p-3">
            <div className="flex items-center justify-between text-[13.5px] font-bold text-[#047857]">
              <span className="flex items-center gap-1.5">
                <Volume2 className="h-4 w-4" /> Voiceover sẵn sàng{localVoDuration ? ` (${localVoDuration.toFixed(1)}s)` : ''}
              </span>
              <a href={resolveArtifactUrl(localVoUrl)} download className="font-mono hover:underline">Tải VO</a>
            </div>
            <audio key={appendMediaNonce(localVoUrl, voNonce)} src={appendMediaNonce(localVoUrl, voNonce)} controls className="w-full" />
          </div>
        )}
      </div>

      {/* 2. BGM Upload + Ducking (Lyria AI collapsed by default) */}
      <div className="space-y-3 rounded-[12px] border border-[#E2E8F0] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 font-display text-[15.5px] font-bold text-[#0F172A]">
            <Music className="h-4 w-4 text-[#0369A1]" />
            <span>2. Nhạc Nền (BGM) &amp; Sidechain Ducking</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="btn-secondary min-h-[38px] cursor-pointer px-3.5 py-1.5 text-sm">
              <Upload className="h-4 w-4 text-[#0369A1]" />
              <span>{uploadingBgm ? 'Đang tải...' : 'Tải BGM (.mp3/.wav)'}</span>
              <input
                type="file"
                accept="audio/mpeg,audio/mp3,audio/wav,audio/mp4,audio/ogg,.mp3,.wav,.m4a,.ogg"
                disabled={uploadingBgm}
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUploadAudio('bgm', f);
                  e.target.value = '';
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => setShowLyriaBgm((v) => !v)}
              className="btn-ghost min-h-[38px] border border-[#E2E8F0] px-3 py-1.5 text-[13px] text-[#475569]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#EA580C]" />
              <span>Hoặc tạo nhạc AI (Lyria 3.5)</span>
              {showLyriaBgm ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {showLyriaBgm && (
          <div className="flex flex-wrap items-center gap-2 rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <input type="text" value={bgmPrompt} onChange={(e) => setBgmPrompt(e.target.value)} placeholder="Mô tả nhạc nền..." className="input-control min-h-[38px] min-w-[200px] flex-1 bg-white text-sm" />
            <input type="number" min={60} max={200} value={bgmBpm} onChange={(e) => setBgmBpm(Math.min(200, Math.max(60, Number(e.target.value) || 110)))} className="input-control min-h-[38px] w-20 bg-white font-mono text-sm" title="BPM" />
            <button type="button" disabled={generatingBgm || !bgmPrompt.trim()} onClick={() => void handleGenerateBgm()} className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-sm">
              {generatingBgm ? 'Đang tạo...' : 'Tạo Lyria'}
            </button>
          </div>
        )}

        {bgmNotice && (
          <div className="rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-2 text-[13.5px] text-[#C2410C]">{bgmNotice}</div>
        )}

        {localBgmUrl && (
          <div className="space-y-1.5 rounded-[9px] border border-[#BAE6FD] bg-[#F0F9FF]/75 p-3">
            <div className="flex items-center justify-between text-[13.5px] font-bold text-[#0369A1]">
              <span>Track BGM đã nạp</span>
              <a href={resolveArtifactUrl(localBgmUrl)} download className="font-mono hover:underline">Tải BGM</a>
            </div>
            <audio key={appendMediaNonce(localBgmUrl, bgmNonce)} src={appendMediaNonce(localBgmUrl, bgmNonce)} controls className="w-full" />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 text-sm">
          <div className="flex min-w-[220px] flex-1 items-center gap-3">
            <span className="font-semibold text-[#475569]">Âm lượng BGM:</span>
            <input type="range" min={-24} max={-6} step={1} value={bgmVolumeDb} onChange={(e) => setBgmVolumeDb(Number(e.target.value))} className="range-orange flex-1" />
            <span className="font-mono font-bold text-[#C2410C]">{bgmVolumeDb} dB</span>
          </div>
          <label className="flex cursor-pointer items-center gap-2 font-semibold text-[#0F172A]">
            <input type="checkbox" checked={duckBgm} onChange={(e) => setDuckBgm(e.target.checked)} className="h-4 w-4 accent-[#FF5A1F]" />
            <span>Tự hạ nhỏ nhạc khi có thoại</span>
          </label>
        </div>
      </div>

      {/* 3. Compact Master Export Strip + Render CTA */}
      <div className="space-y-3.5 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-[#0F172A]">Độ phân giải:</span>
            {(['720p', '1080p', '360p'] as const).map((tier) => (
              <button
                key={tier}
                type="button"
                onClick={() => setResolutionTier(tier)}
                className={`min-h-[34px] cursor-pointer rounded-[7px] border px-2.5 font-mono text-[13.5px] font-bold ${
                  resolutionTier === tier ? 'border-[#EA580C] bg-[#FF5A1F] text-white' : 'border-[#E2E8F0] bg-white text-[#475569]'
                }`}
              >
                {tier}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-1.5 font-semibold text-[#475569]">
              <span>Crossfade:</span>
              <select value={crossfadeSec} onChange={(e) => setCrossfadeSec(Number(e.target.value))} className="input-control min-h-[34px] bg-white px-2 font-mono text-[13.5px]">
                <option value={0}>0s</option>
                <option value={0.25}>0.25s</option>
                <option value={0.3}>0.3s</option>
                <option value={0.5}>0.5s</option>
              </select>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 font-semibold">
              <input type="checkbox" checked={normalizeLoudness} onChange={(e) => setNormalizeLoudness(e.target.checked)} className="h-4 w-4 accent-[#FF5A1F]" />
              <span>-14 LUFS</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 font-semibold">
              <input type="checkbox" checked={burnSubtitles} onChange={(e) => setBurnSubtitles(e.target.checked)} className="h-4 w-4 accent-[#FF5A1F]" />
              <Subtitles className="h-4 w-4 text-[#EA580C]" />
              <span>Đốt phụ đề .ass</span>
            </label>
          </div>
        </div>

        {burnSubtitles && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13.5px] font-semibold text-[#475569]">Kiểu phụ đề:</span>
            {SUBTITLE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => setSubtitlePreset(preset.id)}
                className={`min-h-[34px] cursor-pointer rounded-[7px] border px-3 text-[13.5px] font-semibold ${
                  subtitlePreset === preset.id ? 'border-[#FF5A1F] bg-white text-[#C2410C]' : 'border-[#E2E8F0] bg-white/75 text-[#475569]'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#FED7AA] pt-3">
          <span className="font-mono text-[13.5px] font-semibold text-[#047857]">
            {winningClipCount}/{item.shots.length} clip sẵn sàng ghép Master
          </span>
          <button
            type="button"
            disabled={rendering || winningClipCount === 0}
            onClick={() => void handleRenderMaster()}
            className="btn-primary min-h-[42px] px-5 py-2 text-[14.5px] font-bold"
          >
            {rendering ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
            <span>{rendering ? 'FFmpeg đang render...' : `Render MasterVideo ${resolutionTier}`}</span>
          </button>
        </div>
      </div>

      {/* 4. Rendered Master Playback & Direct Downloads */}
      {(cleanMasterUrl || burnedMasterUrl) && (
        <div className="space-y-3 rounded-[12px] border border-[#A7F3D0] bg-[#ECFDF5]/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-display text-base font-bold text-[#047857]">
              <CheckCircle2 className="h-5 w-5" />
              <span>MasterVideo Đã Sẵn Sàng</span>
              {renderResult?.metrics && (
                <span className="font-mono text-[13px] font-semibold text-[#475569]">
                  · {renderResult.metrics.width}×{renderResult.metrics.height} · {renderResult.metrics.durationSec.toFixed(1)}s
                  {renderResult.integratedLufs !== null ? ` · ${renderResult.integratedLufs.toFixed(1)} LUFS` : ''}
                </span>
              )}
            </div>

            {cleanMasterUrl && burnedMasterUrl && (
              <div className="inline-flex rounded-[7px] border border-[#A7F3D0] bg-white p-0.5">
                <button type="button" onClick={() => setPreviewVariant('burned')} className={`cursor-pointer rounded-[5px] px-2.5 py-1 text-[13px] font-bold ${previewVariant === 'burned' ? 'bg-[#FF5A1F] text-white' : 'text-[#475569]'}`}>
                  Đốt phụ đề
                </button>
                <button type="button" onClick={() => setPreviewVariant('clean')} className={`cursor-pointer rounded-[5px] px-2.5 py-1 text-[13px] font-bold ${previewVariant === 'clean' ? 'bg-[#FF5A1F] text-white' : 'text-[#475569]'}`}>
                  Bản sạch
                </button>
              </div>
            )}
          </div>

          {activePlayerUrl && (
            <video key={activePlayerUrl} src={activePlayerUrl} controls className="h-64 w-full rounded-[10px] bg-[#0F172A] object-contain" />
          )}

          <div className="flex flex-wrap items-center gap-2">
            {burnedMasterUrl && (
              <a href={resolveArtifactUrl(burnedMasterUrl)} download className="btn-primary min-h-[38px] px-3.5 py-1.5 text-[13.5px]">
                <Download className="h-4 w-4" /> MP4 Đốt Phụ Đề
              </a>
            )}
            {cleanMasterUrl && (
              <a href={resolveArtifactUrl(cleanMasterUrl)} download className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-[13.5px]">
                <Download className="h-4 w-4 text-[#EA580C]" /> MP4 Sạch
              </a>
            )}
            {srtUrl && (
              <a href={resolveArtifactUrl(srtUrl)} download className="btn-secondary min-h-[38px] px-3 py-1.5 font-mono text-[13px]">
                <FileText className="h-4 w-4 text-[#0369A1]" /> .srt
              </a>
            )}
            {assUrl && (
              <a href={resolveArtifactUrl(assUrl)} download className="btn-secondary min-h-[38px] px-3 py-1.5 font-mono text-[13px]">
                <Subtitles className="h-4 w-4 text-[#047857]" /> .ass
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
