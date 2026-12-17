import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clapperboard,
  Code2,
  Download,
  FileCode2,
  Film,
  Loader2,
  Mic,
  Music,
  Server,
  Sparkles,
  Subtitles,
  Upload,
  X,
} from 'lucide-react';
import {
  computeExplainerDurationSec,
  type ExplainerFps,
  type ExplainerProject,
  type ExplainerResolutionTier,
  type Shot,
  type SubtitlePreset,
} from '@shared/index';
import {
  attachExplainerToShot,
  fetchBridgeEpisodes,
  fetchEpisodeShotsForBridge,
  getExplainerHtmlExportUrl,
  renderExplainerServerPreview,
  uploadExplainerAudio,
  type AttachExplainerToShotResponse,
  type BridgeEpisodeOption,
} from '@/lib/explainer-api';
import {
  exportExplainerFramesToServer,
  resolveExplainerDimensions,
  type FrameExportProgress,
} from '@/lib/explainer-renderer';
import { navigateTo } from '@/lib/router';
import { useStudioStore } from '@/lib/store';

interface ExplainerExportModalProps {
  open: boolean;
  onClose: () => void;
  project: ExplainerProject;
  onProjectUpdated: (project: ExplainerProject) => void;
  onEnsureSaved: () => Promise<ExplainerProject>;
  initialEpisodeId?: string;
  initialShotId?: string;
}

const VOICE_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'Kore', label: 'Kore — Nữ rõ ràng' },
  { id: 'Zephyr', label: 'Zephyr — Trẻ trung' },
  { id: 'Puck', label: 'Puck — Nam tự nhiên' },
  { id: 'Charon', label: 'Charon — Nam trầm điện ảnh' },
  { id: 'Aoede', label: 'Aoede — Nữ ấm áp' },
  { id: 'Fenrir', label: 'Fenrir — Nam mạnh mẽ' },
];

const SUBTITLE_PRESETS: Array<{ id: SubtitlePreset; label: string }> = [
  { id: 'cinema_16_9', label: 'Điện Ảnh 16:9' },
  { id: 'tiktok_bold', label: 'TikTok Nổi Bật (9:16)' },
  { id: 'minimal', label: 'Tối Giản' },
];

function withNonce(url: string | null | undefined, nonce: number): string {
  if (!url) return '';
  if (!nonce) return url;
  return `${url}${url.includes('?') ? '&' : '?'}v=${nonce}`;
}

export function ExplainerExportModal({
  open,
  onClose,
  project,
  onProjectUpdated,
  onEnsureSaved,
  initialEpisodeId,
  initialShotId,
}: ExplainerExportModalProps): React.ReactElement | null {
  const pushToast = useStudioStore((s) => s.pushToast);
  const refreshBridgeQueue = useStudioStore((s) => s.refreshBridgeQueue);

  // Option A: MP4 60fps Export Config
  const [resolutionTier, setResolutionTier] = useState<ExplainerResolutionTier>(
    project.resolutionTier,
  );
  const [fps, setFps] = useState<ExplainerFps>(project.fps);
  const [includeVoiceover, setIncludeVoiceover] = useState<boolean>(
    Boolean(project.voiceoverPath),
  );
  const [voiceMode, setVoiceMode] = useState<'tts' | 'upload'>(
    project.voiceoverPath ? 'upload' : 'tts',
  );
  const [voiceName, setVoiceName] = useState<string>(project.voiceName || 'Kore');
  const [bgmVolumeDb, setBgmVolumeDb] = useState<number>(project.bgmVolumeDb ?? -18);
  const [duckBgm, setDuckBgm] = useState<boolean>(project.duckBgm ?? true);
  const [normalizeLoudness, setNormalizeLoudness] = useState<boolean>(
    project.normalizeLoudness ?? true,
  );
  const [burnSubtitles, setBurnSubtitles] = useState<boolean>(project.burnSubtitles ?? false);
  const [subtitlePreset, setSubtitlePreset] = useState<SubtitlePreset>(
    project.subtitlePreset ?? (project.aspectRatio === '9:16' ? 'tiktok_bold' : 'cinema_16_9'),
  );

  // Audio upload state
  const [uploadingVo, setUploadingVo] = useState(false);
  const [uploadingBgm, setUploadingBgm] = useState(false);

  // Rendering progress & output state
  const abortRef = useRef<AbortController | null>(null);
  const [rendering, setRendering] = useState(false);
  const [serverPreviewLoading, setServerPreviewLoading] = useState(false);
  const [progress, setProgress] = useState<FrameExportProgress | null>(null);
  const [renderNotice, setRenderNotice] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [videoNonce, setVideoNonce] = useState<number>(0);
  const [previewVariant, setPreviewVariant] = useState<'burned' | 'clean'>(
    project.burnedVideoUrl ? 'burned' : 'clean',
  );

  // Option B: Flow Bridge Attachment state
  const [episodes, setEpisodes] = useState<BridgeEpisodeOption[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>(initialEpisodeId || '');
  const [shots, setShots] = useState<Shot[]>([]);
  const [loadingShots, setLoadingShots] = useState(false);
  const [autoCreateShot, setAutoCreateShot] = useState<boolean>(!initialShotId);
  const [selectedShotId, setSelectedShotId] = useState<string>(initialShotId || '');
  const [approveImmediately, setApproveImmediately] = useState<boolean>(true);
  const [useBurnedVariant, setUseBurnedVariant] = useState<boolean>(false);
  const [attaching, setAttaching] = useState(false);
  const [attachResult, setAttachResult] = useState<AttachExplainerToShotResponse | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);

  // Sync defaults when modal opens
  useEffect(() => {
    if (!open) return;
    setResolutionTier(project.resolutionTier);
    setFps(project.fps);
    setBgmVolumeDb(project.bgmVolumeDb ?? -18);
    setDuckBgm(project.duckBgm ?? true);
    setNormalizeLoudness(project.normalizeLoudness ?? true);
    setBurnSubtitles(project.burnSubtitles ?? false);
    setSubtitlePreset(
      project.subtitlePreset ?? (project.aspectRatio === '9:16' ? 'tiktok_bold' : 'cinema_16_9'),
    );
    setPreviewVariant(project.burnedVideoUrl ? 'burned' : 'clean');
    setRenderError(null);
    setAttachError(null);

    setLoadingEpisodes(true);
    fetchBridgeEpisodes()
      .then((list) => {
        setEpisodes(list);
        if (initialEpisodeId && list.some((e) => e.episodeId === initialEpisodeId)) {
          setSelectedEpisodeId(initialEpisodeId);
        } else if (!selectedEpisodeId && list.length > 0) {
          setSelectedEpisodeId(list[0]!.episodeId);
        }
      })
      .catch(() => {
        setEpisodes([]);
      })
      .finally(() => setLoadingEpisodes(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project.id]);

  // Fetch episode shots whenever selectedEpisodeId changes
  useEffect(() => {
    if (!open || !selectedEpisodeId) {
      setShots([]);
      return;
    }
    setLoadingShots(true);
    fetchEpisodeShotsForBridge(selectedEpisodeId)
      .then((list) => {
        setShots(list);
        if (initialShotId && list.some((s) => s.id === initialShotId)) {
          setSelectedShotId(initialShotId);
          setAutoCreateShot(false);
        } else if (list.length > 0 && !autoCreateShot && !list.some((s) => s.id === selectedShotId)) {
          setSelectedShotId(list[0]!.id);
        }
      })
      .catch(() => setShots([]))
      .finally(() => setLoadingShots(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selectedEpisodeId]);

  // Escape key closes modal when not actively rendering
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !rendering) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, rendering, onClose]);

  const dims = useMemo(
    () => resolveExplainerDimensions(project.aspectRatio, resolutionTier),
    [project.aspectRatio, resolutionTier],
  );
  const totalSec = useMemo(() => computeExplainerDurationSec(project.scenes), [project.scenes]);
  const estFrames = Math.max(1, Math.round(totalSec * fps));

  if (!open) return null;

  const handleUploadAudio = async (kind: 'voiceover' | 'bgm', file: File): Promise<void> => {
    if (kind === 'voiceover') setUploadingVo(true);
    else setUploadingBgm(true);
    try {
      const saved = await onEnsureSaved();
      const res = await uploadExplainerAudio(saved.id, kind, file);
      onProjectUpdated(res.project);
      if (kind === 'voiceover') {
        setIncludeVoiceover(true);
        setVoiceMode('upload');
      }
      pushToast({
        tone: 'success',
        title: `Đã tải ${kind === 'voiceover' ? 'Giọng đọc (VO)' : 'Nhạc nền (BGM)'} "${file.name}"`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Tải tệp âm thanh thất bại',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (kind === 'voiceover') setUploadingVo(false);
      else setUploadingBgm(false);
    }
  };

  const handleRender60fpsMp4 = async (): Promise<ExplainerProject | null> => {
    setRendering(true);
    setRenderError(null);
    setRenderNotice(null);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const saved = await onEnsureSaved();
      const res = await exportExplainerFramesToServer({
        project: {
          ...saved,
          fps,
          resolutionTier,
          bgmVolumeDb,
          duckBgm,
          normalizeLoudness,
          burnSubtitles,
          subtitlePreset,
        },
        resolutionTier,
        fps,
        includeVoiceover,
        generateTts: includeVoiceover && voiceMode === 'tts',
        voiceName,
        bgmPath: saved.bgmPath ?? null,
        bgmVolumeDb,
        duckBgm,
        normalizeLoudness,
        burnSubtitles,
        subtitlePreset,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });

      onProjectUpdated(res.project);
      setVideoNonce(Date.now());
      setPreviewVariant(res.burnedVideoUrl ? 'burned' : 'clean');
      if (res.voiceoverNotice) setRenderNotice(res.voiceoverNotice);

      pushToast({
        tone: 'success',
        title: `Đã xuất MP4 ${res.metrics.width}×${res.metrics.height} (${res.metrics.fps}fps) — $0 phí API!`,
      });
      return res.project;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setRenderNotice('Đã hủy phiên render 60fps theo yêu cầu.');
      } else {
        const msg = err instanceof Error ? err.message : 'Xuất MP4 60fps thất bại.';
        setRenderError(msg);
        pushToast({ tone: 'error', title: 'Xuất MP4 60fps thất bại', description: msg });
      }
      return null;
    } finally {
      setRendering(false);
      abortRef.current = null;
    }
  };

  const handleServerPreview = async (): Promise<void> => {
    setServerPreviewLoading(true);
    setRenderError(null);
    setRenderNotice(null);
    try {
      const saved = await onEnsureSaved();
      const res = await renderExplainerServerPreview(saved.id, {
        fps,
        resolutionTier,
        burnSubtitles,
        subtitlePreset,
      });
      onProjectUpdated(res.project);
      setVideoNonce(Date.now());
      setPreviewVariant(res.burnedVideoUrl ? 'burned' : 'clean');
      pushToast({
        tone: 'success',
        title: `Đã tạo bản xem nhanh FFmpeg (${res.metrics.width}×${res.metrics.height} · ${res.metrics.fps}fps)`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Render preview thất bại.';
      setRenderError(msg);
    } finally {
      setServerPreviewLoading(false);
    }
  };

  const handleAttachToBridge = async (): Promise<void> => {
    if (!selectedEpisodeId) {
      setAttachError('Vui lòng chọn một Tập phim trước khi gắn vào Flow Bridge.');
      return;
    }
    setAttaching(true);
    setAttachError(null);
    setAttachResult(null);

    try {
      let readyProject = await onEnsureSaved();
      // If not rendered yet, render deterministic 60fps MP4 automatically first!
      if (!readyProject.outputVideoPath && !readyProject.burnedVideoPath) {
        const rendered = await handleRender60fpsMp4();
        if (!rendered) {
          setAttaching(false);
          return;
        }
        readyProject = rendered;
      }

      const res = await attachExplainerToShot(readyProject.id, {
        episodeId: selectedEpisodeId,
        shotId: autoCreateShot ? undefined : selectedShotId || undefined,
        autoCreateShot,
        approveImmediately,
        useBurnedVariant: Boolean(useBurnedVariant && readyProject.burnedVideoUrl),
        shotTitle: readyProject.title,
      });

      setAttachResult(res);
      await refreshBridgeQueue();
      pushToast({
        tone: 'success',
        title: `Đã gắn clip 60fps vào ${res.shotCode} (Take #${res.takeNumber})!`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gắn clip vào Flow Bridge thất bại.';
      setAttachError(msg);
      pushToast({ tone: 'error', title: 'Gắn vào Flow Bridge thất bại', description: msg });
    } finally {
      setAttaching(false);
    }
  };

  const cleanUrl = project.outputVideoUrl || null;
  const burnedUrl = project.burnedVideoUrl || null;
  const activePlayerUrl =
    previewVariant === 'burned' && burnedUrl
      ? withNonce(burnedUrl, videoNonce)
      : withNonce(cleanUrl, videoNonce);
  const hasRenderedVideo = Boolean(cleanUrl || burnedUrl);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/55 p-3 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Xuất MP4 60fps và gắn vào Flow Bridge"
    >
      <div className="glass-card flex max-h-[92vh] w-full max-w-[1140px] flex-col overflow-hidden bg-white/95 shadow-2xl">
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] bg-[#FFFBF7] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-[#FF5A1F] text-white shadow-sm">
              <Film className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-[18px] font-bold text-[#0F172A]">
                Xuất MP4 60fps &amp; Gắn vào Flow Bridge
              </h2>
              <p className="text-[13.5px] text-[#475569]">
                {project.title} · {dims.width}×{dims.height} · {fps}fps · {totalSec.toFixed(1)}s ({estFrames} frames · $0 phí API)
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={rendering}
            onClick={onClose}
            className="btn-ghost min-h-[38px] border border-[#E2E8F0] px-3 text-[14px]"
          >
            <X className="h-4 w-4" />
            <span>Đóng</span>
          </button>
        </div>

        {/* Modal Body: 2-Column Export + Hybrid Bridge */}
        <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-5 lg:grid-cols-12">
          {/* LEFT COLUMN (7 cols): Option A — Xuất MP4 60fps ($0 phí API) */}
          <div className="space-y-4 lg:col-span-7">
            <div className="space-y-3.5 rounded-[12px] border border-[#E2E8F0] bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-display text-[16px] font-bold text-[#0F172A]">
                  <Sparkles className="h-4.5 w-4.5 text-[#EA580C]" />
                  <span>Tùy chọn A — Xuất MP4 60fps ($0 phí API)</span>
                </div>
                <span className="chip-orange">H.264 CFR Cục Bộ</span>
              </div>

              {/* Resolution & FPS */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="block text-[13px] font-bold text-[#334155]">Độ phân giải</label>
                  <div className="grid grid-cols-2 gap-1.5 rounded-[9px] border border-[#E2E8F0] bg-[#F1F5F9] p-1">
                    {(['720p', '1080p'] as const).map((tier) => (
                      <button
                        key={tier}
                        type="button"
                        disabled={rendering}
                        onClick={() => setResolutionTier(tier)}
                        className={`min-h-[36px] cursor-pointer rounded-[7px] font-mono text-[13.5px] font-bold ${
                          resolutionTier === tier
                            ? 'bg-[#FF5A1F] text-white shadow-sm'
                            : 'text-[#475569] hover:text-[#0F172A]'
                        }`}
                      >
                        {tier}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[13px] font-bold text-[#334155]">Tốc độ khung hình</label>
                  <div className="grid grid-cols-2 gap-1.5 rounded-[9px] border border-[#E2E8F0] bg-[#F1F5F9] p-1">
                    {([30, 60] as const).map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        disabled={rendering}
                        onClick={() => setFps(rate)}
                        className={`min-h-[36px] cursor-pointer rounded-[7px] font-mono text-[13.5px] font-bold ${
                          fps === rate
                            ? 'bg-[#0F172A] text-white shadow-sm'
                            : 'text-[#475569] hover:text-[#0F172A]'
                        }`}
                      >
                        {rate} fps
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Voiceover (Gemini 3.8 TTS OR Upload) */}
              <div className="space-y-2.5 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-[14px] font-bold text-[#0F172A]">
                    <input
                      type="checkbox"
                      checked={includeVoiceover}
                      onChange={(e) => setIncludeVoiceover(e.target.checked)}
                      className="h-4 w-4 accent-[#FF5A1F]"
                    />
                    <Mic className="h-4 w-4 text-[#EA580C]" />
                    <span>Kèm Lời dẫn Tiếng Việt (Voiceover)</span>
                  </label>

                  {includeVoiceover && (
                    <div className="inline-flex rounded-[8px] border border-[#E2E8F0] bg-white p-0.5">
                      <button
                        type="button"
                        onClick={() => setVoiceMode('tts')}
                        className={`min-h-[30px] cursor-pointer rounded-[6px] px-2.5 text-[13px] font-bold ${
                          voiceMode === 'tts' ? 'bg-[#FF5A1F] text-white' : 'text-[#475569]'
                        }`}
                      >
                        Gemini 3.8 TTS
                      </button>
                      <button
                        type="button"
                        onClick={() => setVoiceMode('upload')}
                        className={`min-h-[30px] cursor-pointer rounded-[6px] px-2.5 text-[13px] font-bold ${
                          voiceMode === 'upload' ? 'bg-[#FF5A1F] text-white' : 'text-[#475569]'
                        }`}
                      >
                        Tải .wav/.mp3
                      </button>
                    </div>
                  )}
                </div>

                {includeVoiceover && voiceMode === 'tts' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={voiceName}
                      onChange={(e) => setVoiceName(e.target.value)}
                      className="input-control min-h-[38px] flex-1 bg-white text-[13.5px] font-semibold"
                    >
                      {VOICE_OPTIONS.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                    <span className="text-[13px] text-[#475569]">
                      Tự đọc `narrationVi` của {project.scenes.length} cảnh
                    </span>
                  </div>
                )}

                {includeVoiceover && voiceMode === 'upload' && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="btn-secondary min-h-[36px] cursor-pointer px-3 py-1 text-[13.5px]">
                      <Upload className="h-4 w-4 text-[#EA580C]" />
                      <span>{uploadingVo ? 'Đang tải VO...' : 'Chọn file VO (.wav / .mp3)'}</span>
                      <input
                        type="file"
                        accept=".wav,.mp3,.m4a,.ogg,.aac,.flac,audio/*"
                        disabled={uploadingVo}
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUploadAudio('voiceover', f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <span className="text-[13px] font-semibold text-[#047857]">
                      {project.voiceoverPath ? '✓ Đã gắn file VO trên máy' : 'Chưa có file VO'}
                    </span>
                  </div>
                )}
              </div>

              {/* Optional BGM + Vietnamese .ass Subtitle Burn-in */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-2 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[13.5px] font-bold text-[#0F172A]">
                      <Music className="h-4 w-4 text-[#0369A1]" />
                      <span>Nhạc nền (BGM)</span>
                    </span>
                    <label className="cursor-pointer rounded-[7px] border border-[#CBD5E1] bg-white px-2.5 py-1 text-[13px] font-bold text-[#0F172A] hover:border-[#FF5A1F]">
                      {uploadingBgm ? 'Đang tải...' : project.bgmPath ? 'Đổi BGM' : 'Tải BGM'}
                      <input
                        type="file"
                        accept=".mp3,.wav,.m4a,.ogg,.aac,.flac,audio/*"
                        disabled={uploadingBgm}
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUploadAudio('bgm', f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                  <div className="flex items-center justify-between text-[13px] text-[#475569]">
                    <span>Âm lượng: {bgmVolumeDb} dB</span>
                    <label className="inline-flex cursor-pointer items-center gap-1">
                      <input
                        type="checkbox"
                        checked={duckBgm}
                        onChange={(e) => setDuckBgm(e.target.checked)}
                        className="accent-[#FF5A1F]"
                      />
                      <span>Ducking</span>
                    </label>
                  </div>
                  <input
                    type="range"
                    min={-34}
                    max={-6}
                    step={1}
                    value={bgmVolumeDb}
                    onChange={(e) => setBgmVolumeDb(Number(e.target.value))}
                    className="h-2 w-full cursor-pointer accent-[#0EA5E9]"
                  />
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] text-[#475569]">
                    <input
                      type="checkbox"
                      checked={normalizeLoudness}
                      onChange={(e) => setNormalizeLoudness(e.target.checked)}
                      className="accent-[#FF5A1F]"
                    />
                    <span>Chuẩn âm lượng YouTube (-14 LUFS)</span>
                  </label>
                </div>

                <div className="space-y-2 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-[13.5px] font-bold text-[#0F172A]">
                    <input
                      type="checkbox"
                      checked={burnSubtitles}
                      onChange={(e) => setBurnSubtitles(e.target.checked)}
                      className="h-4 w-4 accent-[#FF5A1F]"
                    />
                    <Subtitles className="h-4 w-4 text-[#EA580C]" />
                    <span>Đốt phụ đề Tiếng Việt (.ass)</span>
                  </label>
                  <select
                    value={subtitlePreset}
                    disabled={!burnSubtitles}
                    onChange={(e) => setSubtitlePreset(e.target.value as SubtitlePreset)}
                    className="input-control min-h-[36px] w-full bg-white text-[13.5px]"
                  >
                    {SUBTITLE_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  <p className="text-[13px] text-[#64748B]">
                    Luôn tự động xuất kèm tệp `.srt` &amp; `.ass` chuẩn dấu NFC.
                  </p>
                </div>
              </div>

              {/* Primary Render Actions */}
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={rendering || serverPreviewLoading}
                  onClick={() => void handleRender60fpsMp4()}
                  className="btn-primary min-h-[44px] flex-1 px-5 text-[15px]"
                >
                  {rendering ? (
                    <Loader2 className="h-4.5 w-4.5 animate-spin" />
                  ) : (
                    <Film className="h-4.5 w-4.5" />
                  )}
                  <span>
                    {rendering
                      ? `Đang xuất ${progress?.percent ?? 0}%...`
                      : `Xuất MP4 ${fps}fps (${resolutionTier})`}
                  </span>
                </button>

                {rendering ? (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="btn-destructive min-h-[44px] px-4 text-[14px]"
                  >
                    Hủy xuất
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={serverPreviewLoading}
                      onClick={() => void handleServerPreview()}
                      title="Dựng nhanh bản nháp phía server bằng FFmpeg"
                      className="btn-secondary min-h-[44px] px-3.5 text-[13.5px]"
                    >
                      {serverPreviewLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin text-[#EA580C]" />
                      ) : (
                        <Server className="h-4 w-4 text-[#EA580C]" />
                      )}
                      <span>Preview Server</span>
                    </button>

                    <a
                      href={getExplainerHtmlExportUrl(project.id)}
                      download
                      onClick={(e) => {
                        e.preventDefault();
                        void onEnsureSaved().then((saved) => {
                          window.location.href = getExplainerHtmlExportUrl(saved.id);
                        });
                      }}
                      className="btn-secondary min-h-[44px] px-3.5 text-[13.5px]"
                      title="Tải 1 file HTML độc lập có window.seekTo(t) cho CLI/Playwright"
                    >
                      <FileCode2 className="h-4 w-4 text-[#0369A1]" />
                      <span>Tải HTML Độc Lập</span>
                    </a>
                  </>
                )}
              </div>

              {/* Live Frame-Stepping Progress Bar */}
              {progress && (rendering || progress.phase === 'done') && (
                <div className="space-y-1.5 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/80 p-3">
                  <div className="flex items-center justify-between text-[13.5px] font-bold text-[#C2410C]">
                    <span>{progress.message}</span>
                    <span className="font-mono tabular-nums">{progress.percent}%</span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#FED7AA]/70">
                    <div
                      className="h-full rounded-full bg-[#FF5A1F] transition-all duration-150"
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between font-mono text-[13px] text-[#9A3412] tabular-nums">
                    <span>
                      Frame: {progress.renderedFrames}/{progress.totalFrames}
                    </span>
                    <span>
                      Chunks: {progress.chunksUploaded} · {(progress.elapsedMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                </div>
              )}

              {renderNotice && (
                <div className="flex items-start gap-2 rounded-[9px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[13.5px] text-[#92400E]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{renderNotice}</span>
                </div>
              )}

              {renderError && (
                <div className="flex items-start gap-2 rounded-[9px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[13.5px] text-[#B91C1C]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{renderError}</span>
                </div>
              )}

              {/* Playable Rendered MP4 Output & Direct Downloads */}
              {hasRenderedVideo && activePlayerUrl && (
                <div className="space-y-2.5 rounded-[11px] border border-[#A7F3D0] bg-[#ECFDF5]/60 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[14px] font-bold text-[#047857]">
                      <CheckCircle2 className="h-4.5 w-4.5" />
                      <span>
                        MP4 sẵn sàng{' '}
                        {project.metrics
                          ? `(${project.metrics.width}×${project.metrics.height} · ${project.metrics.fps}fps)`
                          : ''}
                      </span>
                    </div>

                    {cleanUrl && burnedUrl && (
                      <div className="inline-flex rounded-[7px] border border-[#A7F3D0] bg-white p-0.5">
                        <button
                          type="button"
                          onClick={() => setPreviewVariant('clean')}
                          className={`min-h-[28px] cursor-pointer rounded-[5px] px-2.5 text-[13px] font-bold ${
                            previewVariant === 'clean' ? 'bg-[#047857] text-white' : 'text-[#475569]'
                          }`}
                        >
                          Bản Sạch
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewVariant('burned')}
                          className={`min-h-[28px] cursor-pointer rounded-[5px] px-2.5 text-[13px] font-bold ${
                            previewVariant === 'burned' ? 'bg-[#047857] text-white' : 'text-[#475569]'
                          }`}
                        >
                          Đã đốt phụ đề
                        </button>
                      </div>
                    )}
                  </div>

                  <video
                    key={activePlayerUrl}
                    src={activePlayerUrl}
                    controls
                    className="max-h-[260px] w-full rounded-[9px] bg-[#0F172A]"
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    {cleanUrl && (
                      <a
                        href={cleanUrl}
                        download
                        className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]"
                      >
                        <Download className="h-4 w-4 text-[#047857]" />
                        <span>Tải Clean MP4</span>
                      </a>
                    )}
                    {burnedUrl && (
                      <a
                        href={burnedUrl}
                        download
                        className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]"
                      >
                        <Download className="h-4 w-4 text-[#EA580C]" />
                        <span>Tải Burned MP4</span>
                      </a>
                    )}
                    {project.srtUrl && (
                      <a
                        href={project.srtUrl}
                        download
                        className="btn-ghost min-h-[36px] border border-[#CBD5E1] bg-white px-3 py-1 font-mono text-[13px]"
                      >
                        .SRT
                      </a>
                    )}
                    {project.assUrl && (
                      <a
                        href={project.assUrl}
                        download
                        className="btn-ghost min-h-[36px] border border-[#CBD5E1] bg-white px-3 py-1 font-mono text-[13px]"
                      >
                        .ASS
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN (5 cols): Option B — Gắn thẳng vào Shot / Flow Bridge */}
          <div className="space-y-4 lg:col-span-5">
            <div className="border-beam space-y-3.5 p-4">
              <div className="flex items-center gap-2 font-display text-[16px] font-bold text-[#0F172A]">
                <Clapperboard className="h-4.5 w-4.5 text-[#EA580C]" />
                <span>Tùy chọn B — Gắn vào Flow Bridge (Hybrid)</span>
              </div>
              <p className="text-[13.5px] leading-relaxed text-[#475569]">
                Ghép trực tiếp clip Code Explainer 60fps này vào Tập phim để trộn cùng các Shot điện ảnh từ Google Flow Veo, tự trích <code className="font-mono font-semibold text-[#0F172A]">last_frame.png</code> nối mạch.
              </p>

              {/* Target Episode Picker */}
              <div className="space-y-1">
                <label className="block text-[13px] font-bold text-[#334155]">
                  Chọn Tập phim đích
                </label>
                {loadingEpisodes ? (
                  <div className="flex items-center gap-2 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13.5px] text-[#64748B]">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Đang tải danh sách Tập phim...</span>
                  </div>
                ) : episodes.length === 0 ? (
                  <div className="rounded-[9px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-2.5 text-[13.5px] text-[#C2410C]">
                    Chưa có Tập phim nào. Hãy tạo nhanh 1 tập tại <strong>AI Tạo Phim</strong> trước.
                  </div>
                ) : (
                  <select
                    value={selectedEpisodeId}
                    onChange={(e) => setSelectedEpisodeId(e.target.value)}
                    className="input-control min-h-[40px] w-full bg-white text-[14px] font-semibold"
                  >
                    {episodes.map((ep) => (
                      <option key={ep.episodeId} value={ep.episodeId}>
                        Tập #{ep.episodeNumber}: {ep.episodeTitle} ({ep.channelName})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Create New Shot vs Existing Shot */}
              <div className="space-y-2 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-[14px] font-bold text-[#0F172A]">
                  <input
                    type="checkbox"
                    checked={autoCreateShot}
                    onChange={(e) => setAutoCreateShot(e.target.checked)}
                    className="h-4 w-4 accent-[#FF5A1F]"
                  />
                  <span>Tự tạo Shot Explainer mới cuối tập</span>
                </label>

                {!autoCreateShot && (
                  <div className="space-y-1 pt-1">
                    <label className="block text-[13px] font-semibold text-[#475569]">
                      Hoặc gắn làm Take mới vào Shot có sẵn:
                    </label>
                    {loadingShots ? (
                      <div className="text-[13px] text-[#64748B]">Đang tải Shot...</div>
                    ) : shots.length === 0 ? (
                      <div className="text-[13px] text-[#C2410C]">
                        Tập này chưa có Shot — hãy bật &ldquo;Tự tạo Shot Explainer mới&rdquo;.
                      </div>
                    ) : (
                      <select
                        value={selectedShotId}
                        onChange={(e) => setSelectedShotId(e.target.value)}
                        className="input-control min-h-[38px] w-full bg-white text-[13.5px]"
                      >
                        {shots.map((sh) => (
                          <option key={sh.id} value={sh.id}>
                            {sh.shotCode} — {(sh.subtitleText || sh.narrationVi || 'Shot').slice(0, 44)}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                <label className="flex cursor-pointer items-center gap-2 pt-1 text-[13.5px] font-semibold text-[#334155]">
                  <input
                    type="checkbox"
                    checked={approveImmediately}
                    onChange={(e) => setApproveImmediately(e.target.checked)}
                    className="h-4 w-4 accent-[#FF5A1F]"
                  />
                  <span>Duyệt ngay làm Take Winner (sẵn sàng ghép Master)</span>
                </label>

                {burnedUrl && (
                  <label className="flex cursor-pointer items-center gap-2 text-[13.5px] font-semibold text-[#334155]">
                    <input
                      type="checkbox"
                      checked={useBurnedVariant}
                      onChange={(e) => setUseBurnedVariant(e.target.checked)}
                      className="h-4 w-4 accent-[#FF5A1F]"
                    />
                    <span>Gắn bản MP4 đã đốt phụ đề Tiếng Việt</span>
                  </label>
                )}
              </div>

              {!hasRenderedVideo && (
                <div className="flex items-start gap-2 rounded-[9px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-2 text-[13px] text-[#C2410C]">
                  <Code2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Chưa có tệp MP4 — nhấn nút dưới sẽ tự động render 60fps rồi gắn thẳng vào Shot trong 1 bước.
                  </span>
                </div>
              )}

              <button
                type="button"
                disabled={attaching || rendering || episodes.length === 0}
                onClick={() => void handleAttachToBridge()}
                className="btn-primary min-h-[44px] w-full text-[15px]"
              >
                {attaching ? (
                  <Loader2 className="h-4.5 w-4.5 animate-spin" />
                ) : (
                  <Clapperboard className="h-4.5 w-4.5" />
                )}
                <span>
                  {attaching
                    ? 'Đang xuất & gắn vào Flow Bridge...'
                    : 'Gắn clip 60fps vào Flow Bridge'}
                </span>
              </button>

              {attachError && (
                <div className="flex items-start gap-2 rounded-[9px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[13.5px] text-[#B91C1C]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{attachError}</span>
                </div>
              )}

              {attachResult && (
                <div className="space-y-2.5 rounded-[11px] border border-[#A7F3D0] bg-[#ECFDF5] p-3.5 text-[13.5px] text-[#065F46]">
                  <div className="flex items-center gap-2 font-bold text-[#047857]">
                    <CheckCircle2 className="h-4.5 w-4.5 shrink-0" />
                    <span>
                      Đã gắn thành công vào {attachResult.shotCode} (Take #{attachResult.takeNumber})!
                    </span>
                  </div>
                  <div className="font-mono text-[13px] text-[#047857]">
                    Engine: {attachResult.engineTrack} · $0 API · 0 credit · Match-cut last_frame.png sẵn sàng
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigateTo('/bridge');
                    }}
                    className="btn-primary min-h-[40px] w-full text-[14px]"
                  >
                    <span>Mở ngay trong Dựng &amp; Xuất Phim</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
