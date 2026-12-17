import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GitCompare,
  Image as ImageIcon,
  Layers,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  TrendingUp,
  Tv,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import type {
  AspectRatio,
  AudioMode,
  BibleAsset,
  BibleAssetType,
  CaseId,
  ChannelTreeNode,
  Episode,
  EpisodeStateDiffResponse,
  HookDiagnosis,
  PlatformType,
} from '@shared/index';
import { api, resolveArtifactUrl, type BibleWithAssets } from '@/lib/api';
import { navigateTo, useRoute } from '@/lib/router';
import { useStudioStore } from '@/lib/store';

export type LibraryTab = 'episodes' | 'bible';

interface LibraryPageProps {
  initialTab?: LibraryTab;
}

const ASSET_TYPE_LABELS: Record<BibleAssetType, { label: string; color: string }> = {
  character: { label: 'Nhân vật', color: 'border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]' },
  location: { label: 'Bối cảnh', color: 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]' },
  prop: { label: 'Đạo cụ', color: 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]' },
  style_plate: { label: 'Style Plate', color: 'border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]' },
  product_plate: { label: 'Product Plate (C3)', color: 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]' },
  contact_sheet: { label: 'Contact Sheet', color: 'border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]' },
  sliced_tile: { label: 'Tile Đã Cắt', color: 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]' },
};

/* -------------------------------------------------------------------------- */
/* Tab 1: Channels, Series & Episodes (Streamlined)                           */
/* -------------------------------------------------------------------------- */
function EpisodesLibraryTab(): React.ReactElement {
  const channels = useStudioStore((s) => s.channels);
  const refreshChannels = useStudioStore((s) => s.refreshChannels);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [selectedChannelId, setSelectedChannelId] = useState('');
  const [selectedSeriesId, setSelectedSeriesId] = useState('');
  const [selectedEpisodeId, setSelectedEpisodeId] = useState('');

  const [editTitle, setEditTitle] = useState('');
  const [editSynopsis, setEditSynopsis] = useState('');
  const [editHook, setEditHook] = useState('');
  const [editScript, setEditScript] = useState('');
  const [editThumb, setEditThumb] = useState('');
  const [savingEpisode, setSavingEpisode] = useState(false);

  const [editingChannelId, setEditingChannelId] = useState<string | null>(null);
  const [editChName, setEditChName] = useState('');
  const [editChNiche, setEditChNiche] = useState('');
  const [editChCase, setEditChCase] = useState<CaseId>('C2');
  const [editChAspect, setEditChAspect] = useState<AspectRatio>('9:16');

  const [editingSeriesId, setEditingSeriesId] = useState<string | null>(null);
  const [editSerTitle, setEditSerTitle] = useState('');
  const [editSerPremise, setEditSerPremise] = useState('');
  const [editSerAudio, setEditSerAudio] = useState<AudioMode>('voiceover_first');

  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  // Collapsed by default toggles
  const [stateDiff, setStateDiff] = useState<EpisodeStateDiffResponse | null>(null);
  const [showStateDiff, setShowStateDiff] = useState(false);
  const [hookDiag, setHookDiag] = useState<HookDiagnosis | null>(null);
  const [showHookPanel, setShowHookPanel] = useState(false);
  const [diagnosingHook, setDiagnosingHook] = useState(false);
  const [applyingVariantId, setApplyingVariantId] = useState<string | null>(null);

  // Inline create forms
  const [createMode, setCreateMode] = useState<'none' | 'channel' | 'series' | 'episode'>('none');
  const [newChName, setNewChName] = useState('');
  const [newChNiche, setNewChNiche] = useState('');
  const [newChCase, setNewChCase] = useState<CaseId>('C1');
  const [newChAspect, setNewChAspect] = useState<AspectRatio>('16:9');
  const [newChPlatform, setNewChPlatform] = useState<PlatformType>('youtube_long');
  const [newSerTitle, setNewSerTitle] = useState('');
  const [newSerPremise, setNewSerPremise] = useState('');
  const [newSerAudio, setNewSerAudio] = useState<AudioMode>('voiceover_first');
  const [newEpTitle, setNewEpTitle] = useState('');
  const [newEpHook, setNewEpHook] = useState('');
  const [newEpScript, setNewEpScript] = useState('');
  const [newEpThumb, setNewEpThumb] = useState('');

  useEffect(() => {
    void refreshChannels();
  }, [refreshChannels]);

  useEffect(() => {
    if (channels.length === 0) {
      if (selectedChannelId) setSelectedChannelId('');
      if (selectedSeriesId) setSelectedSeriesId('');
      if (selectedEpisodeId) setSelectedEpisodeId('');
      return;
    }
    const ch = channels.find((c) => c.id === selectedChannelId) ?? channels[0]!;
    if (ch.id !== selectedChannelId) setSelectedChannelId(ch.id);

    const ser = ch.series.find((s) => s.id === selectedSeriesId) ?? ch.series[0] ?? null;
    const nextSerId = ser?.id ?? '';
    if (nextSerId !== selectedSeriesId) setSelectedSeriesId(nextSerId);

    const ep = ser?.episodes.find((e) => e.id === selectedEpisodeId) ?? ser?.episodes[0] ?? null;
    const nextEpId = ep?.id ?? '';
    if (nextEpId !== selectedEpisodeId) setSelectedEpisodeId(nextEpId);
  }, [channels, selectedChannelId, selectedSeriesId, selectedEpisodeId]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === selectedChannelId) ?? channels[0] ?? null,
    [channels, selectedChannelId],
  );
  const activeSeries = useMemo(
    () => activeChannel?.series.find((s) => s.id === selectedSeriesId) ?? activeChannel?.series[0] ?? null,
    [activeChannel, selectedSeriesId],
  );
  const activeEpisode: Episode | null = useMemo(
    () => activeSeries?.episodes.find((e) => e.id === selectedEpisodeId) ?? activeSeries?.episodes[0] ?? null,
    [activeSeries, selectedEpisodeId],
  );

  useEffect(() => {
    if (!activeEpisode) {
      setEditTitle('');
      setEditSynopsis('');
      setEditHook('');
      setEditScript('');
      setEditThumb('');
      setHookDiag(null);
      setShowHookPanel(false);
      setStateDiff(null);
      return;
    }
    setEditTitle(activeEpisode.title);
    setEditSynopsis(activeEpisode.synopsis);
    setEditHook(activeEpisode.hookText);
    setEditScript(activeEpisode.scriptText);
    setEditThumb(activeEpisode.thumbnailTitle);
    setHookDiag(activeEpisode.hookJson);
    setShowHookPanel(false);

    api
      .getEpisodeStateDiff(activeEpisode.id)
      .then((res) => setStateDiff(res))
      .catch(() => setStateDiff(null));
  }, [activeEpisode]);

  const handleSaveEpisode = async (): Promise<void> => {
    if (!activeEpisode) return;
    setSavingEpisode(true);
    try {
      await api.updateEpisode(activeEpisode.id, {
        title: editTitle.trim() || activeEpisode.title,
        synopsis: editSynopsis,
        hookText: editHook,
        scriptText: editScript,
        thumbnailTitle: editThumb,
      });
      await refreshChannels();
      pushToast({ tone: 'success', title: `Đã lưu nội dung Tập ${activeEpisode.episodeNumber}` });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Lưu tập thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setSavingEpisode(false);
    }
  };

  const startEditChannel = (ch: ChannelTreeNode): void => {
    setEditingChannelId(ch.id);
    setEditChName(ch.name);
    setEditChNiche(ch.niche);
    setEditChCase(ch.defaultCaseId);
    setEditChAspect(ch.defaultAspectRatio);
    setConfirmDeleteKey(null);
  };

  const handleSaveChannel = async (channelId: string): Promise<void> => {
    if (!editChName.trim()) return;
    try {
      await api.updateChannel(channelId, {
        name: editChName.trim(),
        niche: editChNiche.trim() || 'general',
        defaultCaseId: editChCase,
        defaultAspectRatio: editChAspect,
      });
      setEditingChannelId(null);
      await refreshChannels();
      pushToast({ tone: 'success', title: 'Đã cập nhật thông tin Kênh' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Sửa kênh thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  const handleDeleteChannel = async (channelId: string): Promise<void> => {
    try {
      await api.deleteChannel(channelId);
      setConfirmDeleteKey(null);
      if (selectedChannelId === channelId) {
        setSelectedChannelId('');
        setSelectedSeriesId('');
        setSelectedEpisodeId('');
      }
      await refreshChannels();
      pushToast({ tone: 'info', title: 'Đã xóa kênh' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Xóa kênh thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  const startEditSeries = (ser: ChannelTreeNode['series'][number]): void => {
    setEditingSeriesId(ser.id);
    setEditSerTitle(ser.title);
    setEditSerPremise(ser.premise);
    setEditSerAudio(ser.audioMode);
    setConfirmDeleteKey(null);
  };

  const handleSaveSeries = async (seriesId: string): Promise<void> => {
    if (!editSerTitle.trim()) return;
    try {
      await api.updateSeries(seriesId, {
        title: editSerTitle.trim(),
        premise: editSerPremise.trim(),
        audioMode: editSerAudio,
      });
      setEditingSeriesId(null);
      await refreshChannels();
      pushToast({ tone: 'success', title: 'Đã cập nhật Series' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Sửa Series thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  const handleDeleteSeries = async (seriesId: string): Promise<void> => {
    try {
      await api.deleteSeries(seriesId);
      setConfirmDeleteKey(null);
      if (selectedSeriesId === seriesId) {
        setSelectedSeriesId('');
        setSelectedEpisodeId('');
      }
      await refreshChannels();
      pushToast({ tone: 'info', title: 'Đã xóa Series' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Xóa Series thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  const handleDeleteEpisode = async (episodeId: string): Promise<void> => {
    try {
      await api.deleteEpisode(episodeId);
      setConfirmDeleteKey(null);
      if (selectedEpisodeId === episodeId) setSelectedEpisodeId('');
      await refreshChannels();
      pushToast({ tone: 'info', title: 'Đã xóa tập phim' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Xóa tập thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  const handleDiagnoseHook = async (): Promise<void> => {
    if (!activeEpisode || !editHook.trim()) return;
    setDiagnosingHook(true);
    try {
      const res = await api.diagnoseHook({
        episodeId: activeEpisode.id,
        openingText: editHook.trim(),
        niche: activeChannel?.niche ?? 'storytelling',
        language: activeChannel?.language ?? 'vi-VN',
        targetAudience: 'Khán giả Việt Nam 18-35',
      });
      setHookDiag(res);
      setShowHookPanel(true);
      pushToast({
        tone: res.score >= 75 ? 'success' : 'warning',
        title: `Hook Doctor chấm ${res.score}/100`,
        description: `${res.wordCountFirst3s} từ (~${res.estimatedSecondsAt140Wpm.toFixed(1)}s) · ${res.variants.length} biến thể gợi ý.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không thể chẩn đoán Hook',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setDiagnosingHook(false);
    }
  };

  const handleApplyHookVariant = async (variantId: string, text: string): Promise<void> => {
    if (!activeEpisode) return;
    setApplyingVariantId(variantId);
    try {
      await api.applyHook({ episodeId: activeEpisode.id, hookText: text, variantId });
      setEditHook(text);
      await refreshChannels();
      pushToast({ tone: 'success', title: 'Đã áp dụng biến thể Hook mới' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Áp dụng Hook thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setApplyingVariantId(null);
    }
  };

  const handleCreateChannel = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!newChName.trim() || !newChNiche.trim()) return;
    try {
      const ch = await api.createChannel({
        name: newChName.trim(),
        niche: newChNiche.trim(),
        language: 'vi-VN',
        defaultAspectRatio: newChAspect,
        defaultCaseId: newChCase,
        targetPlatform: newChPlatform,
        weeklyCadenceTarget: 3,
        styleManifesto: '',
      });
      await refreshChannels();
      setSelectedChannelId(ch.id);
      setCreateMode('none');
      setNewChName('');
      setNewChNiche('');
      pushToast({ tone: 'success', title: `Đã tạo kênh "${ch.name}"` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Tạo kênh thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  const handleCreateSeries = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!activeChannel || !newSerTitle.trim()) return;
    try {
      const ser = await api.createSeries({
        channelId: activeChannel.id,
        bibleId: activeChannel.bibles[0]?.id ?? null,
        title: newSerTitle.trim(),
        premise: newSerPremise.trim(),
        audioMode: newSerAudio,
        defaultCaseId: activeChannel.defaultCaseId,
        aspectRatio: activeChannel.defaultAspectRatio,
        targetDurationSec: 60,
        centerSafeFraming: true,
      });
      await refreshChannels();
      setSelectedSeriesId(ser.id);
      setCreateMode('none');
      setNewSerTitle('');
      setNewSerPremise('');
      pushToast({ tone: 'success', title: `Đã tạo Series "${ser.title}"` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Tạo Series thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  const handleCreateEpisode = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!activeSeries || !newEpTitle.trim()) return;
    try {
      const ep = await api.createEpisode({
        seriesId: activeSeries.id,
        title: newEpTitle.trim(),
        hookText: newEpHook.trim(),
        synopsis: '',
        scriptText: newEpScript.trim(),
        thumbnailTitle: newEpThumb.trim(),
      });
      await refreshChannels();
      setSelectedEpisodeId(ep.id);
      setCreateMode('none');
      setNewEpTitle('');
      setNewEpHook('');
      setNewEpScript('');
      setNewEpThumb('');
      pushToast({ tone: 'success', title: `Đã tạo Tập ${ep.episodeNumber} (kế thừa State[N-1])` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Tạo tập mới thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  const tuning = activeSeries?.nextEpisodeTuning;

  return (
    <div className="space-y-5">
      {tuning && (
        <div className="glass-card border-l-4 border-l-[#0EA5E9] px-5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm">
              <TrendingUp className="h-4 w-4 shrink-0 text-[#0369A1]" />
              <span>
                <strong className="text-[#0F172A]">Post-Mortem Tuning ({activeSeries?.title}):</strong>{' '}
                {tuning.hookPacingAdjustment} · {tuning.titleDirective}
              </span>
            </div>
            <span className="rounded border border-[#BAE6FD] bg-[#F0F9FF] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#0369A1]">
              Hook ≤ {tuning.targetHookWordsMax} từ/3s
            </span>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left 4 cols: Channel -> Series -> Episode Tree */}
        <aside className="glass-card flex flex-col space-y-4 p-5 xl:col-span-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3.5">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold text-[#0F172A]">
              <Tv className="h-5 w-5 text-[#EA580C]" />
              <span>Kênh &amp; Tập Phim</span>
            </h2>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCreateMode(createMode === 'channel' ? 'none' : 'channel')}
                className="btn-secondary min-h-[36px] px-2.5 py-1 text-[13.5px]"
              >
                + Kênh
              </button>
              <button
                type="button"
                disabled={!activeChannel}
                onClick={() => setCreateMode(createMode === 'series' ? 'none' : 'series')}
                className="btn-secondary min-h-[36px] px-2.5 py-1 text-[13.5px]"
              >
                + Series
              </button>
              <button
                type="button"
                disabled={!activeSeries}
                onClick={() => setCreateMode(createMode === 'episode' ? 'none' : 'episode')}
                className="btn-primary min-h-[36px] px-3 py-1 text-[13.5px]"
              >
                + Tập
              </button>
            </div>
          </div>

          {createMode === 'channel' && (
            <form onSubmit={handleCreateChannel} className="space-y-2.5 rounded-[10px] border border-[#FED7AA] bg-white p-3.5">
              <div className="font-display text-base font-bold">Tạo kênh mới</div>
              <input
                type="text"
                required
                value={newChName}
                onChange={(e) => setNewChName(e.target.value)}
                placeholder="Tên kênh..."
                className="input-control min-h-[38px] w-full text-sm"
              />
              <input
                type="text"
                required
                value={newChNiche}
                onChange={(e) => setNewChNiche(e.target.value)}
                placeholder="Ngách nội dung..."
                className="input-control min-h-[38px] w-full text-sm"
              />
              <div className="grid grid-cols-3 gap-2">
                <select value={newChCase} onChange={(e) => setNewChCase(e.target.value as CaseId)} className="input-control min-h-[38px] px-2 font-mono text-[13.5px]">
                  {(['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] as CaseId[]).map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select value={newChAspect} onChange={(e) => setNewChAspect(e.target.value as AspectRatio)} className="input-control min-h-[38px] px-2 font-mono text-[13.5px]">
                  <option value="9:16">9:16</option>
                  <option value="16:9">16:9</option>
                </select>
                <select value={newChPlatform} onChange={(e) => setNewChPlatform(e.target.value as PlatformType)} className="input-control min-h-[38px] px-2 font-mono text-[13.5px]">
                  <option value="youtube_shorts">Shorts</option>
                  <option value="youtube_long">YT Long</option>
                  <option value="tiktok">TikTok</option>
                </select>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setCreateMode('none')} className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]">Hủy</button>
                <button type="submit" className="btn-primary min-h-[36px] px-3.5 py-1 text-[13.5px]">Tạo</button>
              </div>
            </form>
          )}

          {createMode === 'series' && activeChannel && (
            <form onSubmit={handleCreateSeries} className="space-y-2.5 rounded-[10px] border border-[#FED7AA] bg-white p-3.5">
              <div className="font-display text-base font-bold">Tạo Series ({activeChannel.name})</div>
              <input type="text" required value={newSerTitle} onChange={(e) => setNewSerTitle(e.target.value)} placeholder="Tên Series..." className="input-control min-h-[38px] w-full text-sm" />
              <textarea rows={2} value={newSerPremise} onChange={(e) => setNewSerPremise(e.target.value)} placeholder="Tiền đề cốt truyện..." className="input-control w-full text-sm" />
              <select value={newSerAudio} onChange={(e) => setNewSerAudio(e.target.value as AudioMode)} className="input-control min-h-[38px] w-full font-mono text-[13.5px]">
                <option value="voiceover_first">voiceover_first (TTS tiếng Việt)</option>
                <option value="native_dialogue_hero">native_dialogue_hero (≤6s)</option>
                <option value="lyria_bpm_grid">lyria_bpm_grid</option>
              </select>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setCreateMode('none')} className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]">Hủy</button>
                <button type="submit" className="btn-primary min-h-[36px] px-3.5 py-1 text-[13.5px]">Tạo Series</button>
              </div>
            </form>
          )}

          {createMode === 'episode' && activeSeries && (
            <form onSubmit={handleCreateEpisode} className="space-y-2.5 rounded-[10px] border border-[#A7F3D0] bg-white p-3.5">
              <div className="font-display text-base font-bold text-[#047857]">Tạo Tập mới (kế thừa State[N-1])</div>
              <input type="text" required value={newEpTitle} onChange={(e) => setNewEpTitle(e.target.value)} placeholder="Tiêu đề tập..." className="input-control min-h-[38px] w-full text-sm" />
              <input type="text" value={newEpHook} onChange={(e) => setNewEpHook(e.target.value)} placeholder="Hook 3s đầu (≤12 từ)..." className="input-control min-h-[38px] w-full text-sm" />
              <textarea rows={2} value={newEpScript} onChange={(e) => setNewEpScript(e.target.value)} placeholder="Kịch bản sơ bộ..." className="input-control w-full text-sm" />
              <input type="text" value={newEpThumb} onChange={(e) => setNewEpThumb(e.target.value)} placeholder="Chữ Thumbnail (≤4 từ)" className="input-control min-h-[38px] w-full text-sm" />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setCreateMode('none')} className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]">Hủy</button>
                <button type="submit" className="btn-primary min-h-[36px] px-3.5 py-1 text-[13.5px]">
                  <Plus className="h-4 w-4" /> Tạo &amp; Nối State
                </button>
              </div>
            </form>
          )}

          <div className="space-y-3">
            {channels.length === 0 ? (
              <div className="rounded-[12px] border border-dashed border-[#CBD5E1] bg-white/80 p-6 text-center">
                <div className="font-display text-base font-bold">Chưa có kênh nào</div>
                <p className="mt-1 text-sm text-[#475569]">
                  Bấm <strong>+ Kênh</strong> hoặc mở <strong>AI Tạo Phim</strong> để tự dựng trọn bộ.
                </p>
                <button type="button" onClick={() => navigateTo('/autopilot')} className="btn-primary mt-3 min-h-[38px] px-4 py-1.5 text-sm">
                  <Sparkles className="h-4 w-4" /> Mở AI Tạo Phim
                </button>
              </div>
            ) : (
              channels.map((ch) => {
                const chActive = ch.id === activeChannel?.id;
                const isEditingCh = editingChannelId === ch.id;
                const chDelKey = `ch:${ch.id}`;

                return (
                  <div
                    key={ch.id}
                    className={`rounded-[12px] border p-3.5 transition-all ${
                      chActive
                        ? 'border-[#FF5A1F] bg-white/95 shadow-sm ring-1 ring-[#FF5A1F]/15'
                        : 'border-[#E2E8F0] bg-white/75 hover:border-[#FDBA74]'
                    }`}
                  >
                    {isEditingCh ? (
                      <div className="space-y-2 rounded-[9px] border border-[#FED7AA] bg-[#FFF7ED]/50 p-2.5">
                        <input type="text" value={editChName} onChange={(e) => setEditChName(e.target.value)} className="input-control min-h-[36px] w-full text-sm font-bold" />
                        <input type="text" value={editChNiche} onChange={(e) => setEditChNiche(e.target.value)} className="input-control min-h-[36px] w-full text-sm" />
                        <div className="grid grid-cols-2 gap-2">
                          <select value={editChCase} onChange={(e) => setEditChCase(e.target.value as CaseId)} className="input-control min-h-[36px] px-2 font-mono text-[13px]">
                            {(['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] as CaseId[]).map((c) => (
                              <option key={c} value={c}>{c}</option>
                            ))}
                          </select>
                          <select value={editChAspect} onChange={(e) => setEditChAspect(e.target.value as AspectRatio)} className="input-control min-h-[36px] px-2 font-mono text-[13px]">
                            <option value="9:16">9:16</option>
                            <option value="16:9">16:9</option>
                          </select>
                        </div>
                        <div className="flex justify-end gap-1.5">
                          <button type="button" onClick={() => setEditingChannelId(null)} className="btn-secondary min-h-[34px] px-2.5 py-1 text-[13px]">Hủy</button>
                          <button type="button" onClick={() => void handleSaveChannel(ch.id)} className="btn-primary min-h-[34px] px-3 py-1 text-[13px]">Lưu</button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedChannelId(ch.id);
                            setSelectedSeriesId(ch.series[0]?.id ?? '');
                            setSelectedEpisodeId(ch.series[0]?.episodes[0]?.id ?? '');
                          }}
                          className="min-w-0 flex-1 cursor-pointer text-left"
                        >
                          <div className="truncate font-display text-base font-bold text-[#0F172A]">{ch.name}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13.5px] text-[#475569]">
                            <span className="truncate">{ch.niche}</span>
                            <span className="rounded border border-[#FED7AA] bg-[#FFF7ED] px-1.5 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                              {ch.defaultCaseId} · {ch.defaultAspectRatio}
                            </span>
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-1">
                          <button type="button" onClick={() => startEditChannel(ch)} title="Sửa kênh" className="cursor-pointer rounded p-1.5 text-[#64748B] hover:bg-[#FFF7ED] hover:text-[#C2410C]">
                            <Pencil className="h-4 w-4" />
                          </button>
                          {confirmDeleteKey === chDelKey ? (
                            <div className="flex items-center gap-1">
                              <button type="button" onClick={() => void handleDeleteChannel(ch.id)} className="cursor-pointer rounded bg-[#DC2626] px-2 py-0.5 text-[13px] font-bold text-white">Xóa</button>
                              <button type="button" onClick={() => setConfirmDeleteKey(null)} className="cursor-pointer rounded border border-[#E2E8F0] bg-white px-2 py-0.5 text-[13px]">Hủy</button>
                            </div>
                          ) : (
                            <button type="button" onClick={() => setConfirmDeleteKey(chDelKey)} title="Xóa kênh" className="cursor-pointer rounded p-1.5 text-[#64748B] hover:bg-[#FEF2F2] hover:text-[#DC2626]">
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {ch.series.map((ser) => {
                      const isEditingSer = editingSeriesId === ser.id;
                      const serDelKey = `ser:${ser.id}`;
                      return (
                        <div key={ser.id} className="mt-3 space-y-1.5 border-t border-[#E2E8F0] pt-2.5">
                          {isEditingSer ? (
                            <div className="space-y-2 rounded-[9px] border border-[#FED7AA] bg-[#FFF7ED]/50 p-2.5">
                              <input type="text" value={editSerTitle} onChange={(e) => setEditSerTitle(e.target.value)} className="input-control min-h-[34px] w-full text-sm font-bold" />
                              <textarea rows={2} value={editSerPremise} onChange={(e) => setEditSerPremise(e.target.value)} className="input-control w-full text-[13.5px]" />
                              <select value={editSerAudio} onChange={(e) => setEditSerAudio(e.target.value as AudioMode)} className="input-control min-h-[34px] w-full font-mono text-[13px]">
                                <option value="voiceover_first">voiceover_first</option>
                                <option value="native_dialogue_hero">native_dialogue_hero</option>
                                <option value="lyria_bpm_grid">lyria_bpm_grid</option>
                                <option value="silent_broll_music">silent_broll_music</option>
                              </select>
                              <div className="flex justify-end gap-1.5">
                                <button type="button" onClick={() => setEditingSeriesId(null)} className="btn-secondary min-h-[32px] px-2.5 py-0.5 text-[13px]">Hủy</button>
                                <button type="button" onClick={() => void handleSaveSeries(ser.id)} className="btn-primary min-h-[32px] px-3 py-0.5 text-[13px]">Lưu</button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedChannelId(ch.id);
                                  setSelectedSeriesId(ser.id);
                                  setSelectedEpisodeId(ser.episodes[0]?.id ?? '');
                                }}
                                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left text-[14.5px] font-bold text-[#C2410C]"
                              >
                                <Layers className="h-4 w-4 shrink-0" />
                                <span className="truncate">{ser.title}</span>
                                <span className="shrink-0 font-mono text-[13px] font-semibold text-[#64748B]">({ser.episodes.length})</span>
                              </button>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => navigateTo('/autopilot', { mode: 'next_episode', seriesId: ser.id })}
                                  className="cursor-pointer rounded border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 text-[13px] font-bold text-[#C2410C] hover:bg-[#FFEDD5]"
                                >
                                  +AI Tập {ser.episodes.length + 1}
                                </button>
                                <button type="button" onClick={() => startEditSeries(ser)} title="Sửa Series" className="cursor-pointer rounded p-1 text-[#64748B] hover:text-[#C2410C]">
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                {confirmDeleteKey === serDelKey ? (
                                  <button type="button" onClick={() => void handleDeleteSeries(ser.id)} className="cursor-pointer rounded bg-[#DC2626] px-2 py-0.5 text-[13px] font-bold text-white">Xóa?</button>
                                ) : (
                                  <button type="button" onClick={() => setConfirmDeleteKey(serDelKey)} title="Xóa Series" className="cursor-pointer rounded p-1 text-[#64748B] hover:text-[#DC2626]">
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          )}

                          <div className="space-y-1 pl-1">
                            {ser.episodes.map((ep) => {
                              const epActive = ep.id === activeEpisode?.id;
                              const epDelKey = `ep:${ep.id}`;
                              return (
                                <div
                                  key={ep.id}
                                  className={`flex min-h-[40px] items-center justify-between gap-2 rounded-[8px] border px-2.5 py-1 text-sm ${
                                    epActive
                                      ? 'border-[#FED7AA] bg-[#FFF7ED] font-bold text-[#0F172A] shadow-[inset_3px_0_0_#FF5A1F]'
                                      : 'border-transparent text-[#475569] hover:bg-[#FFF7ED]/60'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedChannelId(ch.id);
                                      setSelectedSeriesId(ser.id);
                                      setSelectedEpisodeId(ep.id);
                                    }}
                                    className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-left"
                                  >
                                    <span className="truncate">
                                      <span className="mr-1.5 font-mono text-[13px] font-bold text-[#C2410C]">
                                        E{String(ep.episodeNumber).padStart(2, '0')}
                                      </span>
                                      {ep.title}
                                    </span>
                                    <span className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[13px] font-semibold ${ep.stateOut ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]' : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]'}`}>
                                      {ep.stateOut ? 'State✓' : ep.status}
                                    </span>
                                  </button>
                                  {confirmDeleteKey === epDelKey ? (
                                    <button type="button" onClick={() => void handleDeleteEpisode(ep.id)} className="shrink-0 cursor-pointer rounded bg-[#DC2626] px-2 py-0.5 text-[13px] font-bold text-white">Xóa</button>
                                  ) : (
                                    <button type="button" onClick={() => setConfirmDeleteKey(epDelKey)} title="Xóa tập" className="shrink-0 cursor-pointer rounded p-1 text-[#64748B] hover:text-[#DC2626]">
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right 8 cols: Episode Workbench + On-demand Hook Doctor + Collapsible State Diff */}
        <div className="space-y-5 xl:col-span-8">
          {!activeEpisode ? (
            <div className="glass-card space-y-3 p-10 text-center text-[15px] text-[#475569]">
              <div>
                {activeSeries
                  ? `Series "${activeSeries.title}" chưa có tập nào.`
                  : 'Chọn 1 tập ở cột bên trái để chỉnh sửa kịch bản, Hook & State Graph.'}
              </div>
              {activeSeries && (
                <button
                  type="button"
                  onClick={() => navigateTo('/autopilot', { mode: 'next_episode', seriesId: activeSeries.id })}
                  className="btn-primary min-h-[40px] px-4 py-2 text-sm"
                >
                  <Sparkles className="h-4 w-4" /> AI Viết Tập 1 Cho Series Này
                </button>
              )}
            </div>
          ) : (
            <>
              <section className="glass-card space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 font-mono text-sm font-bold text-[#C2410C]">
                        Tập {activeEpisode.episodeNumber}
                      </span>
                      <h2 className="font-display text-lg font-bold text-[#0F172A]">{activeEpisode.title}</h2>
                    </div>
                    <p className="mt-1 text-sm text-[#475569]">
                      {activeChannel?.name} · {activeSeries?.title} ·{' '}
                      <span className="font-mono font-semibold text-[#0F172A]">{activeSeries?.audioMode}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {activeSeries && (
                      <button
                        type="button"
                        onClick={() => navigateTo('/autopilot', { mode: 'next_episode', seriesId: activeSeries.id })}
                        className="btn-secondary min-h-[38px] border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-1.5 text-sm text-[#C2410C]"
                      >
                        <Sparkles className="h-4 w-4 text-[#EA580C]" />
                        <span>+AI Tập {activeSeries.episodes.length + 1}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={savingEpisode}
                      onClick={() => void handleSaveEpisode()}
                      className="btn-primary min-h-[38px] px-4 py-1.5 text-sm"
                    >
                      <Save className="h-4 w-4" />
                      <span>{savingEpisode ? 'Đang lưu...' : 'Lưu tập'}</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-sm font-semibold text-[#0F172A]">Tiêu đề tập</label>
                    <input type="text" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} className="input-control min-h-[40px] w-full text-sm font-semibold" />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm font-semibold text-[#0F172A]">Tóm tắt / Cliffhanger</label>
                    <input type="text" value={editSynopsis} onChange={(e) => setEditSynopsis(e.target.value)} placeholder="Câu chốt mở tập sau..." className="input-control min-h-[40px] w-full text-sm" />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
                  <div className="md:col-span-2">
                    <label className="mb-1 flex items-center justify-between text-sm font-semibold text-[#0F172A]">
                      <span>Hook 3 giây đầu (≤12 từ)</span>
                      {hookDiag && !showHookPanel && (
                        <button
                          type="button"
                          onClick={() => setShowHookPanel(true)}
                          className="cursor-pointer font-mono text-[13px] font-bold text-[#C2410C] hover:underline"
                        >
                          Điểm Hook: {hookDiag.score}/100 · Xem gợi ý
                        </button>
                      )}
                    </label>
                    <div className="flex gap-2">
                      <input type="text" value={editHook} onChange={(e) => setEditHook(e.target.value)} className="input-control min-h-[40px] flex-1 text-sm" />
                      <button
                        type="button"
                        disabled={diagnosingHook}
                        onClick={() => void handleDiagnoseHook()}
                        className="btn-secondary min-h-[40px] shrink-0 border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-1.5 text-sm text-[#C2410C]"
                      >
                        <Sparkles className="h-4 w-4 text-[#EA580C]" />
                        <span>{diagnosingHook ? 'Đang chấm...' : 'Hook Doctor'}</span>
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-sm font-semibold text-[#0F172A]">Chữ Thumbnail (≤4 từ)</label>
                    <input type="text" value={editThumb} onChange={(e) => setEditThumb(e.target.value)} className="input-control min-h-[40px] w-full font-mono text-sm font-bold text-[#C2410C]" />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-sm font-semibold text-[#0F172A]">Kịch bản / Lời bình</label>
                  <textarea rows={5} value={editScript} onChange={(e) => setEditScript(e.target.value)} className="input-control w-full px-3.5 py-2.5 text-[14.5px] leading-relaxed" />
                </div>

                {/* Dismissible Hook Doctor Panel (shown on click) */}
                {showHookPanel && hookDiag && (
                  <div className="rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/70 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <span className="flex h-10 w-10 items-center justify-center rounded-[9px] bg-[#FF5A1F] font-mono text-base font-bold text-white">
                          {hookDiag.score}
                        </span>
                        <div>
                          <div className="font-display text-base font-bold text-[#0F172A]">3-Second Hook Doctor</div>
                          <div className="font-mono text-[13px] text-[#475569]">
                            {hookDiag.wordCountFirst3s} từ (~{hookDiag.estimatedSecondsAt140Wpm.toFixed(1)}s) ·{' '}
                            {hookDiag.hasActionAtZeroSec ? '✓ Hành động 0s' : '✗ Thiếu hành động 0s'} ·{' '}
                            {hookDiag.hasOpenLoop ? '✓ Open-Loop' : '✗ Thiếu Open-Loop'}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowHookPanel(false)}
                        className="cursor-pointer rounded p-1.5 text-[#64748B] hover:bg-white"
                        aria-label="Đóng Hook Doctor"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    {hookDiag.issues.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {hookDiag.issues.map((issue, i) => (
                          <span key={i} className="inline-flex items-center gap-1 rounded border border-[#FED7AA] bg-white px-2.5 py-0.5 text-[13px] font-semibold text-[#C2410C]">
                            <AlertTriangle className="h-3.5 w-3.5" /> {issue}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                      {hookDiag.variants.map((v) => (
                        <div key={v.id} className="flex flex-col rounded-[10px] border border-[#E2E8F0] bg-white p-3">
                          <div className="flex items-center justify-between gap-2 font-mono text-[13px]">
                            <span className="font-bold text-[#C2410C]">{v.angle}</span>
                            <span className="font-bold text-[#047857]">~{v.expectedScore}/100 · {v.estimatedWords} từ</span>
                          </div>
                          <p className="mt-1.5 text-sm font-semibold text-[#0F172A]">&ldquo;{v.text}&rdquo;</p>
                          <button
                            type="button"
                            disabled={applyingVariantId === v.id}
                            onClick={() => void handleApplyHookVariant(v.id, v.text)}
                            className="btn-secondary mt-2.5 min-h-[34px] self-end px-3 py-1 text-[13px]"
                          >
                            <Zap className="h-3.5 w-3.5 text-[#EA580C]" />
                            <span>{applyingVariantId === v.id ? 'Đang áp dụng...' : 'Áp dụng'}</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Collapsible State[N-1] -> State[N] Toggle */}
                <div className="border-t border-[#E2E8F0] pt-3">
                  <button
                    type="button"
                    onClick={() => setShowStateDiff((v) => !v)}
                    className="flex w-full cursor-pointer items-center justify-between rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 text-left text-sm font-bold text-[#0F172A] hover:border-[#FDBA74]"
                  >
                    <span className="flex items-center gap-2">
                      <GitCompare className="h-4 w-4 text-[#EA580C]" />
                      <span>Xem State[N-1] → State[N]</span>
                      <span className={`rounded border px-2 py-0.5 font-mono text-[13px] ${activeEpisode.stateOut ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]' : 'border-[#E2E8F0] bg-white text-[#64748B]'}`}>
                        {activeEpisode.stateOut ? 'Đã commit' : 'Chờ Gate 3'}
                      </span>
                    </span>
                    {showStateDiff ? <ChevronUp className="h-4 w-4 text-[#64748B]" /> : <ChevronDown className="h-4 w-4 text-[#64748B]" />}
                  </button>

                  {showStateDiff && (
                    <div className="mt-3 space-y-3">
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3.5 text-sm">
                          <div className="font-mono text-[13px] font-bold text-[#0369A1]">
                            STATE_IN (Từ Tập {activeEpisode.stateIn.episodeNumber})
                          </div>
                          <p className="mt-1.5 text-[#475569]">{activeEpisode.stateIn.worldStateSummary}</p>
                          {activeEpisode.stateIn.cliffhangerHook && (
                            <div className="mt-2 rounded bg-[#FFF7ED] px-2.5 py-1.5 text-[13.5px] text-[#C2410C]">
                              <strong>Cliffhanger vào:</strong> {activeEpisode.stateIn.cliffhangerHook}
                            </div>
                          )}
                        </div>
                        <div className="rounded-[10px] border border-[#A7F3D0] bg-white p-3.5 text-sm">
                          <div className="font-mono text-[13px] font-bold text-[#047857]">
                            STATE_OUT (Đầu ra Tập {activeEpisode.episodeNumber})
                          </div>
                          {activeEpisode.stateOut ? (
                            <>
                              <p className="mt-1.5 text-[#0F172A]">{activeEpisode.stateOut.worldStateSummary}</p>
                              {activeEpisode.stateOut.cliffhangerHook && (
                                <div className="mt-2 rounded bg-[#ECFDF5] px-2.5 py-1.5 text-[13.5px] text-[#047857]">
                                  <strong>Cliffhanger Tập {activeEpisode.episodeNumber + 1}:</strong>{' '}
                                  {activeEpisode.stateOut.cliffhangerHook}
                                </div>
                              )}
                            </>
                          ) : (
                            <p className="mt-1.5 text-[#64748B]">Sẽ tự commit sau khi duyệt Gate 3.</p>
                          )}
                        </div>
                      </div>

                      {stateDiff && stateDiff.diffs.length > 0 && (
                        <div className="divide-y divide-[#E2E8F0] overflow-hidden rounded-[9px] border border-[#E2E8F0] bg-white text-[13.5px]">
                          {stateDiff.diffs.map((d, i) => (
                            <div key={i} className="grid grid-cols-1 gap-1 px-3 py-2 sm:grid-cols-12">
                              <span className="font-mono font-bold text-[#C2410C] sm:col-span-3">{d.field}</span>
                              <span className="text-[#64748B] sm:col-span-4">{d.before || '—'}</span>
                              <span className="flex items-center gap-1 font-semibold text-[#047857] sm:col-span-5">
                                <ArrowRight className="h-3.5 w-3.5 shrink-0" /> {d.after || '—'}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {activeSeries && activeSeries.episodes.length > 1 && (
                        <div className="rounded-[9px] border border-[#E2E8F0] bg-white p-3 text-[13.5px]">
                          <div className="mb-2 flex items-center gap-1.5 font-bold text-[#0F172A]">
                            <Activity className="h-4 w-4 text-[#EA580C]" /> Sổ cái Hook toàn Series
                          </div>
                          <div className="space-y-1.5">
                            {activeSeries.episodes.map((ep) => (
                              <div key={ep.id} className="flex flex-wrap items-center justify-between gap-2">
                                <span>
                                  <strong className="mr-1.5 font-mono text-[#C2410C]">E{String(ep.episodeNumber).padStart(2, '0')}</strong>
                                  {ep.hookText || '(Chưa có Hook)'}
                                </span>
                                {ep.stateOut?.cliffhangerHook && (
                                  <span className="inline-flex items-center gap-1 text-[#047857]">
                                    <CheckCircle2 className="h-3.5 w-3.5" /> {ep.stateOut.cliffhangerHook}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Tab 2: Characters & Visual Bible (Streamlined)                             */
/* -------------------------------------------------------------------------- */
function VisualBibleLibraryTab(): React.ReactElement {
  const channels = useStudioStore((s) => s.channels);
  const refreshChannels = useStudioStore((s) => s.refreshChannels);
  const refreshBridgeQueue = useStudioStore((s) => s.refreshBridgeQueue);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [bibles, setBibles] = useState<BibleWithAssets[]>([]);
  const [selectedBibleId, setSelectedBibleId] = useState('');
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState<BibleAssetType | 'all'>('all');

  const [showCreateBible, setShowCreateBible] = useState(false);
  const [newBibleChannelId, setNewBibleChannelId] = useState('');
  const [newBibleName, setNewBibleName] = useState('');
  const [newBibleStyle, setNewBibleStyle] = useState('35mm cinematic realism, cohesive color grading');
  const [newBibleLighting, setNewBibleLighting] = useState('Balanced atmospheric cinematic key lighting');
  const [creatingBible, setCreatingBible] = useState(false);
  const [confirmDeleteBibleId, setConfirmDeleteBibleId] = useState<string | null>(null);

  const [styleToken, setStyleToken] = useState('');
  const [lightingLock, setLightingLock] = useState('');
  const [lensGrammar, setLensGrammar] = useState('');
  const [negativeGlobal, setNegativeGlobal] = useState('');
  const [showAdvancedDna, setShowAdvancedDna] = useState(false);
  const [savingBible, setSavingBible] = useState(false);

  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<BibleAssetType>('character');
  const [newRoleTag, setNewRoleTag] = useState('');
  const [newPromptToken, setNewPromptToken] = useState('');
  const [newWardrobeLock, setNewWardrobeLock] = useState('');
  const [newBrandLabel, setNewBrandLabel] = useState('');
  const [newAssetFile, setNewAssetFile] = useState<File | null>(null);
  const [newAssetPreview, setNewAssetPreview] = useState('');
  const [creatingAsset, setCreatingAsset] = useState(false);
  const newAssetPreviewRef = useRef('');
  newAssetPreviewRef.current = newAssetPreview;

  const [uploadingAssetId, setUploadingAssetId] = useState<string | null>(null);
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState<BibleAssetType>('character');
  const [editRoleTag, setEditRoleTag] = useState('');
  const [editPromptToken, setEditPromptToken] = useState('');
  const [editWardrobeLock, setEditWardrobeLock] = useState('');
  const [editBrandLabel, setEditBrandLabel] = useState('');
  const [savingAsset, setSavingAsset] = useState(false);

  useEffect(() => {
    return () => {
      if (newAssetPreviewRef.current) URL.revokeObjectURL(newAssetPreviewRef.current);
    };
  }, []);

  useEffect(() => {
    if (!newBibleChannelId && channels[0]?.id) setNewBibleChannelId(channels[0].id);
  }, [channels, newBibleChannelId]);

  const loadBibles = async (preferBibleId?: string): Promise<void> => {
    setLoading(true);
    try {
      const list = await api.getBibles();
      setBibles(list);
      if (preferBibleId && list.some((b) => b.id === preferBibleId)) {
        setSelectedBibleId(preferBibleId);
      } else if (list.length > 0 && !list.some((b) => b.id === selectedBibleId)) {
        setSelectedBibleId(list[0]!.id);
      } else if (list.length === 0) {
        setSelectedBibleId('');
      }
    } catch (err) {
      pushToast({ tone: 'error', title: 'Không thể tải Visual Bible', description: err instanceof Error ? err.message : '' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshChannels();
    void loadBibles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeBible = useMemo(
    () => bibles.find((b) => b.id === selectedBibleId) ?? bibles[0] ?? null,
    [bibles, selectedBibleId],
  );

  useEffect(() => {
    if (!activeBible) return;
    setStyleToken(activeBible.styleToken);
    setLightingLock(activeBible.lightingLock);
    setLensGrammar(activeBible.lensGrammar);
    setNegativeGlobal(activeBible.negativePromptGlobal);
  }, [activeBible]);

  const hasSlicedTiles = useMemo(
    () => Boolean(activeBible?.assets.some((a) => a.assetType === 'sliced_tile')),
    [activeBible],
  );

  const filteredAssets = useMemo(() => {
    if (!activeBible) return [];
    if (filterType === 'all') return activeBible.assets;
    return activeBible.assets.filter((a) => a.assetType === filterType);
  }, [activeBible, filterType]);

  const handleCreateBible = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!newBibleName.trim()) return;
    let channelId = newBibleChannelId || channels[0]?.id;
    setCreatingBible(true);
    try {
      if (!channelId) {
        const ch = await api.createChannel({
          name: newBibleName.trim(),
          niche: 'creative_series',
          language: 'vi-VN',
          defaultAspectRatio: '9:16',
          defaultCaseId: 'C2',
          targetPlatform: 'youtube_shorts',
          weeklyCadenceTarget: 3,
          styleManifesto: newBibleStyle.trim(),
        });
        channelId = ch.id;
        await refreshChannels();
      }
      const created = await api.createVisualBible({
        channelId,
        name: newBibleName.trim(),
        styleToken: newBibleStyle.trim() || '35mm cinematic realism, cohesive color grading',
        lightingLock: newBibleLighting.trim() || 'Balanced atmospheric cinematic lighting',
        colorPalette: [],
        lensGrammar: '35mm anamorphic, shallow depth of field',
        audioTheme: '',
        negativePromptGlobal: 'blurry, watermark, distorted text, morphing limbs',
      });
      await Promise.all([loadBibles(created.id), refreshChannels()]);
      setShowCreateBible(false);
      setNewBibleName('');
      pushToast({ tone: 'success', title: `Đã tạo Visual Bible "${created.name}"` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Tạo Visual Bible thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setCreatingBible(false);
    }
  };

  const handleDeleteBible = async (bibleId: string): Promise<void> => {
    try {
      await api.deleteVisualBible(bibleId);
      setConfirmDeleteBibleId(null);
      await Promise.all([loadBibles(), refreshChannels()]);
      pushToast({ tone: 'info', title: 'Đã xóa Visual Bible' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Xóa Visual Bible thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  const handleSaveBibleStyle = async (): Promise<void> => {
    if (!activeBible) return;
    setSavingBible(true);
    try {
      await api.updateBible(activeBible.id, {
        styleToken,
        lightingLock,
        lensGrammar,
        negativePromptGlobal: negativeGlobal,
      });
      await loadBibles(activeBible.id);
      pushToast({ tone: 'success', title: 'Đã lưu Style DNA' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Lưu Style DNA thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setSavingBible(false);
    }
  };

  const handlePickNewAssetFile = (file: File | undefined): void => {
    if (newAssetPreview) URL.revokeObjectURL(newAssetPreview);
    if (!file) {
      setNewAssetFile(null);
      setNewAssetPreview('');
      return;
    }
    setNewAssetFile(file);
    setNewAssetPreview(URL.createObjectURL(file));
  };

  const handleCreateAsset = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!activeBible || !newName.trim()) return;
    setCreatingAsset(true);
    try {
      const created = await api.createBibleAsset(activeBible.id, {
        assetType: newType,
        name: newName.trim(),
        roleTag: newRoleTag.trim() || newType.toUpperCase(),
        promptToken: newPromptToken.trim(),
        wardrobeLock: newWardrobeLock.trim() || undefined,
        gridLayout: 'none',
        packagingLocked: newType === 'product_plate',
        brandLabelExactText: newType === 'product_plate' ? newBrandLabel.trim() || undefined : undefined,
      });
      if (newAssetFile) await api.uploadBibleAssetImage(created.id, newAssetFile);
      await Promise.all([loadBibles(activeBible.id), refreshBridgeQueue()]);
      setShowAddForm(false);
      setNewName('');
      setNewRoleTag('');
      setNewPromptToken('');
      setNewWardrobeLock('');
      setNewBrandLabel('');
      handlePickNewAssetFile(undefined);
      pushToast({ tone: 'success', title: `Đã thêm "${created.name}" vào Visual Bible` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Thêm tài sản thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setCreatingAsset(false);
    }
  };

  const handleDirectUploadAssetImage = async (asset: BibleAsset, file: File | undefined): Promise<void> => {
    if (!file) return;
    setUploadingAssetId(asset.id);
    try {
      await api.uploadBibleAssetImage(asset.id, file);
      await Promise.all([loadBibles(activeBible?.id), refreshBridgeQueue()]);
      pushToast({ tone: 'success', title: `Đã tải ảnh gốc cho ${asset.name}` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Tải ảnh thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setUploadingAssetId(null);
    }
  };

  const startEditAsset = (asset: BibleAsset): void => {
    setEditingAssetId(asset.id);
    setEditName(asset.name);
    setEditType(asset.assetType);
    setEditRoleTag(asset.roleTag);
    setEditPromptToken(asset.promptToken);
    setEditWardrobeLock(asset.lockMetadata.wardrobeLock ?? '');
    setEditBrandLabel(asset.lockMetadata.brandLabelExactText ?? '');
  };

  const handleSaveEditAsset = async (assetId: string): Promise<void> => {
    if (!editName.trim()) return;
    setSavingAsset(true);
    try {
      await api.updateBibleAsset(assetId, {
        name: editName.trim(),
        assetType: editType,
        roleTag: editRoleTag.trim(),
        promptToken: editPromptToken.trim(),
        wardrobeLock: editWardrobeLock.trim() || undefined,
        packagingLocked: editType === 'product_plate',
        brandLabelExactText: editType === 'product_plate' ? editBrandLabel.trim() || undefined : undefined,
      });
      setEditingAssetId(null);
      await Promise.all([loadBibles(activeBible?.id), refreshBridgeQueue()]);
      pushToast({ tone: 'success', title: 'Đã cập nhật tài sản' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Cập nhật thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setSavingAsset(false);
    }
  };

  const handleDeleteAsset = async (assetId: string): Promise<void> => {
    try {
      await api.deleteBibleAsset(assetId);
      if (editingAssetId === assetId) setEditingAssetId(null);
      await Promise.all([loadBibles(activeBible?.id), refreshBridgeQueue()]);
      pushToast({ tone: 'info', title: 'Đã xóa tài sản' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Xóa thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  if (loading && bibles.length === 0) {
    return <div className="glass-card p-10 text-center text-[15px] text-[#475569]">Đang tải Visual Bible...</div>;
  }

  if (!activeBible) {
    return (
      <div className="mx-auto max-w-2xl">
        <div className="border-beam p-7 text-center">
          <div className="relative z-[2] space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
              <BookOpen className="h-6 w-6" />
            </div>
            <h2 className="font-display text-xl font-bold text-[#0F172A]">Chưa có Visual Bible nào</h2>
            <p className="text-[14.5px] text-[#475569]">
              Visual Bible lưu ảnh chân dung nhân vật và phong cách khóa hình ảnh cho toàn bộ series.
            </p>
            <div className="flex flex-wrap justify-center gap-2.5">
              <button type="button" onClick={() => navigateTo('/autopilot')} className="btn-primary min-h-[40px] px-4 py-2 text-sm">
                <Sparkles className="h-4 w-4" /> Dùng AI Tạo Phim
              </button>
              <button type="button" onClick={() => setShowCreateBible((v) => !v)} className="btn-secondary min-h-[40px] px-4 py-2 text-sm">
                <Plus className="h-4 w-4 text-[#EA580C]" /> Tạo Visual Bible thủ công
              </button>
            </div>
            {showCreateBible && (
              <form onSubmit={handleCreateBible} className="mt-4 space-y-3 rounded-[12px] border border-[#FED7AA] bg-white p-4 text-left">
                <input type="text" required value={newBibleName} onChange={(e) => setNewBibleName(e.target.value)} placeholder="Tên Visual Bible..." className="input-control w-full text-sm" />
                <input type="text" value={newBibleStyle} onChange={(e) => setNewBibleStyle(e.target.value)} placeholder="Style Token..." className="input-control w-full font-mono text-[13.5px]" />
                <input type="text" value={newBibleLighting} onChange={(e) => setNewBibleLighting(e.target.value)} placeholder="Lighting Lock..." className="input-control w-full font-mono text-[13.5px]" />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setShowCreateBible(false)} className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-sm">Hủy</button>
                  <button type="submit" disabled={creatingBible} className="btn-primary min-h-[38px] px-4 py-1.5 text-sm">
                    {creatingBible ? 'Đang tạo...' : 'Tạo Bible'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      {/* Left 4 cols: Visual Bible List + Style DNA */}
      <div className="space-y-5 xl:col-span-4">
        <section className="glass-card space-y-4 p-5">
          <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3.5">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold text-[#0F172A]">
              <BookOpen className="h-5 w-5 text-[#EA580C]" />
              <span>Visual Bibles ({bibles.length})</span>
            </h2>
            <button type="button" onClick={() => setShowCreateBible((v) => !v)} className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]">
              <Plus className="h-4 w-4 text-[#EA580C]" /> Tạo Bible
            </button>
          </div>

          {showCreateBible && (
            <form onSubmit={handleCreateBible} className="space-y-2.5 rounded-[10px] border border-[#FED7AA] bg-white p-3.5">
              {channels.length > 0 && (
                <select value={newBibleChannelId} onChange={(e) => setNewBibleChannelId(e.target.value)} className="input-control min-h-[38px] w-full text-sm">
                  {channels.map((ch) => (
                    <option key={ch.id} value={ch.id}>Kênh: {ch.name}</option>
                  ))}
                </select>
              )}
              <input type="text" required value={newBibleName} onChange={(e) => setNewBibleName(e.target.value)} placeholder="Tên Visual Bible..." className="input-control min-h-[38px] w-full text-sm" />
              <input type="text" value={newBibleStyle} onChange={(e) => setNewBibleStyle(e.target.value)} placeholder="Style Token..." className="input-control min-h-[38px] w-full font-mono text-[13.5px]" />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowCreateBible(false)} className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]">Hủy</button>
                <button type="submit" disabled={creatingBible} className="btn-primary min-h-[36px] px-3.5 py-1 text-[13.5px]">Lưu</button>
              </div>
            </form>
          )}

          <div className="space-y-2">
            {bibles.map((b) => {
              const active = b.id === activeBible.id;
              const confirmingDel = confirmDeleteBibleId === b.id;
              return (
                <div
                  key={b.id}
                  className={`flex items-center gap-2 rounded-[10px] border px-3 py-2.5 transition-all ${
                    active ? 'border-[#FF5A1F] bg-[#FFF7ED] shadow-[inset_3px_0_0_#FF5A1F]' : 'border-[#E2E8F0] bg-white/80 hover:border-[#FDBA74]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedBibleId(b.id)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-left"
                  >
                    <span className="truncate font-display text-[15px] font-bold text-[#0F172A]">{b.name}</span>
                    <span className="shrink-0 rounded border border-[#E2E8F0] bg-white px-2 py-0.5 font-mono text-[13px] font-bold text-[#475569]">
                      {b.assets.length}
                    </span>
                  </button>
                  {!confirmingDel ? (
                    <button type="button" onClick={() => setConfirmDeleteBibleId(b.id)} title="Xóa Bible" className="cursor-pointer rounded p-1.5 text-[#64748B] hover:text-[#DC2626]">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  ) : (
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => void handleDeleteBible(b.id)} className="cursor-pointer rounded bg-[#DC2626] px-2 py-0.5 text-[13px] font-bold text-white">Xóa</button>
                      <button type="button" onClick={() => setConfirmDeleteBibleId(null)} className="cursor-pointer rounded border border-[#E2E8F0] bg-white px-2 py-0.5 text-[13px]">Hủy</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Style DNA Editor (Lens & Negative collapsed inside toggle) */}
        <section className="glass-card space-y-3.5 p-5">
          <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
            <h2 className="font-display text-base font-bold text-[#0F172A]">Style DNA ({activeBible.name})</h2>
            <button type="button" disabled={savingBible} onClick={() => void handleSaveBibleStyle()} className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]">
              <Save className="h-4 w-4" /> {savingBible ? 'Đang lưu...' : 'Lưu DNA'}
            </button>
          </div>

          <div>
            <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">Style Token</label>
            <textarea rows={2} value={styleToken} onChange={(e) => setStyleToken(e.target.value)} className="input-control w-full font-mono text-[13.5px]" />
          </div>
          <div>
            <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">Lighting Lock</label>
            <input type="text" value={lightingLock} onChange={(e) => setLightingLock(e.target.value)} className="input-control min-h-[38px] w-full font-mono text-[13.5px]" />
          </div>

          <button
            type="button"
            onClick={() => setShowAdvancedDna((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[13.5px] font-semibold text-[#475569] hover:text-[#0F172A]"
          >
            <span>Style DNA nâng cao (Lens &amp; Negative)</span>
            {showAdvancedDna ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {showAdvancedDna && (
            <div className="space-y-3 pt-1">
              <div>
                <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">Lens Grammar</label>
                <input type="text" value={lensGrammar} onChange={(e) => setLensGrammar(e.target.value)} className="input-control min-h-[38px] w-full font-mono text-[13.5px]" />
              </div>
              <div>
                <label className="mb-1 block text-[13.5px] font-semibold text-[#0F172A]">Global Negative Prompt</label>
                <input type="text" value={negativeGlobal} onChange={(e) => setNegativeGlobal(e.target.value)} className="input-control min-h-[38px] w-full font-mono text-[13.5px] text-[#B91C1C]" />
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Right 8 cols: Asset Vault (Direct Portrait Upload + Inline Edit) */}
      <div className="xl:col-span-8">
        <section className="glass-card space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
            <div>
              <h2 className="font-display text-lg font-bold text-[#0F172A]">
                Nhân Vật &amp; Bối Cảnh ({activeBible.name})
              </h2>
              <p className="text-sm text-[#475569]">
                Tải trực tiếp ảnh gốc nhân vật / sản phẩm để đồng bộ sang Google Flow Ingredients.
              </p>
            </div>
            <button type="button" onClick={() => setShowAddForm((v) => !v)} className="btn-primary min-h-[40px] px-4 py-1.5 text-sm">
              <Plus className="h-4 w-4" /> Thêm nhân vật / tài sản
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'Tất cả' },
                { id: 'character', label: 'Nhân vật' },
                { id: 'location', label: 'Bối cảnh' },
                { id: 'prop', label: 'Đạo cụ' },
                { id: 'product_plate', label: 'Product Plate' },
                ...(hasSlicedTiles ? [{ id: 'sliced_tile' as const, label: 'PNG Đã Cắt' }] : []),
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterType(f.id)}
                className={`min-h-[36px] cursor-pointer rounded-[8px] border px-3 py-1 text-[13.5px] font-semibold transition-colors ${
                  filterType === f.id
                    ? 'border-[#EA580C] bg-[#FF5A1F] text-white'
                    : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#FDBA74]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {showAddForm && (
            <form onSubmit={handleCreateAsset} className="grid grid-cols-1 gap-3 rounded-[12px] border border-[#FED7AA] bg-white p-4 sm:grid-cols-2">
              <div className="font-display text-base font-bold sm:col-span-2">Thêm nhân vật / tài sản mới</div>
              <input type="text" required value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Tên nhân vật / tài sản..." className="input-control min-h-[40px] text-sm" />
              <select value={newType} onChange={(e) => setNewType(e.target.value as BibleAssetType)} className="input-control min-h-[40px] text-sm">
                <option value="character">Nhân vật</option>
                <option value="location">Bối cảnh</option>
                <option value="prop">Đạo cụ</option>
                <option value="style_plate">Style Plate</option>
                <option value="product_plate">Product Plate (C3)</option>
              </select>
              <input type="text" value={newRoleTag} onChange={(e) => setNewRoleTag(e.target.value)} placeholder="Vai trò (NAM CHÍNH, BỐI CẢNH...)" className="input-control min-h-[40px] font-mono text-[13.5px]" />
              {newType === 'product_plate' ? (
                <input type="text" value={newBrandLabel} onChange={(e) => setNewBrandLabel(e.target.value)} placeholder="Chữ nhãn gốc trên bao bì..." className="input-control min-h-[40px] border-[#FED7AA] bg-[#FFF7ED] text-sm" />
              ) : (
                <input type="text" value={newWardrobeLock} onChange={(e) => setNewWardrobeLock(e.target.value)} placeholder="Khóa trang phục..." className="input-control min-h-[40px] text-sm" />
              )}
              <textarea rows={2} value={newPromptToken} onChange={(e) => setNewPromptToken(e.target.value)} placeholder="Mô tả ngoại hình / Prompt DNA tiếng Anh..." className="input-control font-mono text-[13.5px] sm:col-span-2" />

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-dashed border-[#FDBA74] bg-[#FFF7ED]/60 p-3 sm:col-span-2">
                <div className="flex items-center gap-3">
                  {newAssetPreview ? (
                    <img src={newAssetPreview} alt="Xem trước" className="h-12 w-12 rounded-[8px] border border-[#FED7AA] object-cover" />
                  ) : (
                    <div className="flex h-11 w-11 items-center justify-center rounded-[8px] border border-[#FED7AA] bg-white text-[#EA580C]">
                      <ImageIcon className="h-5 w-5" />
                    </div>
                  )}
                  <div className="text-sm font-semibold text-[#0F172A]">
                    {newAssetFile ? newAssetFile.name : 'Tải ảnh gốc ngay (tùy chọn)'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {newAssetFile && (
                    <button type="button" onClick={() => handlePickNewAssetFile(undefined)} className="btn-ghost min-h-[36px] px-2.5 text-[13.5px] text-[#DC2626]">Bỏ ảnh</button>
                  )}
                  <label className="btn-secondary min-h-[38px] cursor-pointer px-3.5 py-1.5 text-[13.5px]">
                    <Upload className="h-4 w-4 text-[#EA580C]" />
                    <span>{newAssetFile ? 'Đổi ảnh' : 'Chọn ảnh'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/*"
                      className="hidden"
                      onChange={(e) => {
                        handlePickNewAssetFile(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-2 sm:col-span-2">
                <button type="button" onClick={() => { setShowAddForm(false); handlePickNewAssetFile(undefined); }} className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-sm">Hủy</button>
                <button type="submit" disabled={creatingAsset} className="btn-primary min-h-[38px] px-4 py-1.5 text-sm">
                  {creatingAsset ? 'Đang lưu...' : 'Lưu vào Vault'}
                </button>
              </div>
            </form>
          )}

          {filteredAssets.length === 0 ? (
            <div className="rounded-[12px] border border-dashed border-[#CBD5E1] bg-white/75 p-8 text-center text-sm text-[#475569]">
              Chưa có tài sản nào trong mục này. Bấm <strong>&ldquo;Thêm nhân vật / tài sản&rdquo;</strong> để tải ảnh trực tiếp.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredAssets.map((asset: BibleAsset) => {
                const badge = ASSET_TYPE_LABELS[asset.assetType];
                const imgUrl = resolveArtifactUrl(asset.previewUrl || asset.filePath);
                const isProduct = asset.assetType === 'product_plate' || asset.lockMetadata.packagingLocked;
                const isEditing = editingAssetId === asset.id;
                const isUploading = uploadingAssetId === asset.id;

                return (
                  <div key={asset.id} className="flex flex-col rounded-[12px] border border-[#E2E8F0] bg-white/90 p-3.5 transition-all hover:border-[#FDBA74]">
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold text-[#C2410C]">Sửa tài sản</span>
                          <button type="button" onClick={() => setEditingAssetId(null)} className="cursor-pointer rounded p-1 text-[#64748B]">
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                        <input type="text" value={editName} onChange={(e) => setEditName(e.target.value)} className="input-control min-h-[36px] w-full text-sm font-bold" />
                        <div className="grid grid-cols-2 gap-1.5">
                          <select value={editType} onChange={(e) => setEditType(e.target.value as BibleAssetType)} className="input-control min-h-[36px] px-2 text-[13px]">
                            <option value="character">Nhân vật</option>
                            <option value="location">Bối cảnh</option>
                            <option value="prop">Đạo cụ</option>
                            <option value="style_plate">Style Plate</option>
                            <option value="product_plate">Product Plate</option>
                          </select>
                          <input type="text" value={editRoleTag} onChange={(e) => setEditRoleTag(e.target.value)} placeholder="Role..." className="input-control min-h-[36px] px-2 font-mono text-[13px]" />
                        </div>
                        <input type="text" value={editWardrobeLock} onChange={(e) => setEditWardrobeLock(e.target.value)} placeholder="Trang phục..." className="input-control min-h-[36px] w-full text-[13.5px]" />
                        {editType === 'product_plate' && (
                          <input type="text" value={editBrandLabel} onChange={(e) => setEditBrandLabel(e.target.value)} placeholder="Nhãn bao bì..." className="input-control min-h-[36px] w-full text-[13.5px]" />
                        )}
                        <textarea rows={3} value={editPromptToken} onChange={(e) => setEditPromptToken(e.target.value)} className="input-control w-full font-mono text-[13px]" />
                        <div className="flex justify-end gap-1.5">
                          <button type="button" onClick={() => setEditingAssetId(null)} className="btn-secondary min-h-[34px] px-2.5 text-[13px]">Hủy</button>
                          <button type="button" disabled={savingAsset} onClick={() => void handleSaveEditAsset(asset.id)} className="btn-primary min-h-[34px] px-3 text-[13px]">Lưu</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className={`inline-block rounded border px-2 py-0.5 font-mono text-[13px] font-semibold ${badge.color}`}>
                              {badge.label}
                            </span>
                            <h3 className="mt-1.5 truncate font-display text-base font-bold text-[#0F172A]">{asset.name}</h3>
                            {asset.roleTag && <div className="truncate font-mono text-[13px] text-[#64748B]">{asset.roleTag}</div>}
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <button type="button" onClick={() => startEditAsset(asset)} title="Sửa" className="cursor-pointer rounded p-1.5 text-[#64748B] hover:bg-[#FFF7ED] hover:text-[#C2410C]">
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button type="button" onClick={() => void handleDeleteAsset(asset.id)} title="Xóa" className="cursor-pointer rounded p-1.5 text-[#64748B] hover:bg-[#FEF2F2] hover:text-[#DC2626]">
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>

                        {imgUrl ? (
                          <div className="mt-2.5 overflow-hidden rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC]">
                            <img src={imgUrl} alt={asset.name} className="h-40 w-full object-contain" />
                          </div>
                        ) : (
                          <div className="mt-2.5 flex h-32 flex-col items-center justify-center gap-1 rounded-[10px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-3 text-center text-[13px] text-[#64748B]">
                            <ImageIcon className="h-5 w-5 text-[#EA580C]" />
                            <span>Chưa có ảnh chân dung</span>
                          </div>
                        )}

                        <label className={`mt-2.5 min-h-[36px] w-full cursor-pointer px-3 py-1.5 text-[13.5px] ${imgUrl ? 'btn-secondary' : 'btn-primary'}`}>
                          {isUploading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4 shrink-0" />}
                          <span>{isUploading ? 'Đang tải...' : imgUrl ? 'Đổi ảnh gốc' : 'Tải ảnh lên'}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/*"
                            disabled={isUploading}
                            className="hidden"
                            onChange={(e) => {
                              void handleDirectUploadAssetImage(asset, e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                        </label>

                        {isProduct && (
                          <div className="mt-2.5 flex items-start gap-1.5 rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-1.5 text-[13px] text-[#C2410C]">
                            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>Khóa nhãn C3 — không viết lại chữ nhãn trong prompt.</span>
                          </div>
                        )}

                        <p className="mt-2.5 line-clamp-3 font-mono text-[13px] leading-relaxed text-[#475569]">
                          {asset.promptToken || '(Chưa có Prompt DNA)'}
                        </p>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Unified LibraryPage Hub                                                    */
/* -------------------------------------------------------------------------- */
export function LibraryPage({ initialTab }: LibraryPageProps): React.ReactElement {
  const route = useRoute();
  const queryTab = route.params.get('tab');
  const resolvedDefault: LibraryTab =
    queryTab === 'bible' || queryTab === 'episodes'
      ? queryTab
      : initialTab ?? 'episodes';

  const [activeTab, setActiveTab] = useState<LibraryTab>(resolvedDefault);

  useEffect(() => {
    if (queryTab === 'bible' || queryTab === 'episodes') {
      setActiveTab(queryTab);
    } else if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab, queryTab]);

  return (
    <div className="w-full space-y-5 font-sans text-[#0F172A]">
      {/* 2-Tab Unified Hub Switcher */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('episodes')}
            className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[9px] px-4 py-2 text-[14.5px] font-bold transition-all ${
              activeTab === 'episodes'
                ? 'bg-[#FF5A1F] text-white shadow-sm'
                : 'border border-[#E2E8F0] bg-white text-[#475569] hover:border-[#FDBA74] hover:text-[#C2410C]'
            }`}
          >
            <Tv className="h-4 w-4" />
            <span>1. Kênh &amp; Tập Phim</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('bible')}
            className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[9px] px-4 py-2 text-[14.5px] font-bold transition-all ${
              activeTab === 'bible'
                ? 'bg-[#FF5A1F] text-white shadow-sm'
                : 'border border-[#E2E8F0] bg-white text-[#475569] hover:border-[#FDBA74] hover:text-[#C2410C]'
            }`}
          >
            <BookOpen className="h-4 w-4" />
            <span>2. Nhân Vật &amp; Visual Bible</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => navigateTo('/autopilot')}
          className="btn-secondary min-h-[38px] border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-1.5 text-sm text-[#C2410C]"
        >
          <Sparkles className="h-4 w-4 text-[#EA580C]" />
          <span>Tạo dự án mới bằng AI</span>
        </button>
      </div>

      {activeTab === 'episodes' ? <EpisodesLibraryTab /> : <VisualBibleLibraryTab />}
    </div>
  );
}
