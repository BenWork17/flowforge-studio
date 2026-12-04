import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  GitCompare,
  Layers,
  Pencil,
  Plus,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  Tv,
  X,
  Zap,
} from 'lucide-react';
import type {
  AspectRatio,
  AudioMode,
  CaseId,
  ChannelTreeNode,
  ComplianceAuditResult,
  Episode,
  EpisodeStateDiffResponse,
  HookDiagnosis,
  PlatformType,
} from '@shared/index';
import { api } from '@/lib/api';
import { navigateTo } from '@/lib/router';
import { useStudioStore } from '@/lib/store';

export function ChannelsPage(): React.ReactElement {
  const channels = useStudioStore((s) => s.channels);
  const refreshChannels = useStudioStore((s) => s.refreshChannels);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [selectedChannelId, setSelectedChannelId] = useState<string>('');
  const [selectedSeriesId, setSelectedSeriesId] = useState<string>('');
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>('');

  // Editable episode draft
  const [editTitle, setEditTitle] = useState('');
  const [editSynopsis, setEditSynopsis] = useState('');
  const [editHook, setEditHook] = useState('');
  const [editScript, setEditScript] = useState('');
  const [editThumb, setEditThumb] = useState('');
  const [savingEpisode, setSavingEpisode] = useState(false);

  // Inline Edit & Delete states for Channel / Series / Episode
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

  // State Graph Diff
  const [stateDiff, setStateDiff] = useState<EpisodeStateDiffResponse | null>(null);

  // Hook Doctor
  const [hookDiag, setHookDiag] = useState<HookDiagnosis | null>(null);
  const [diagnosingHook, setDiagnosingHook] = useState(false);
  const [applyingVariantId, setApplyingVariantId] = useState<string | null>(null);

  // Compliance & Anti-Slop Audit
  const [complianceResult, setComplianceResult] = useState<ComplianceAuditResult | null>(null);
  const [auditingCompliance, setAuditingCompliance] = useState(false);

  // Inline creation forms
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

  // Sync editor fields + load State Graph Diff on episode change
  useEffect(() => {
    if (!activeEpisode) {
      setEditTitle('');
      setEditSynopsis('');
      setEditHook('');
      setEditScript('');
      setEditThumb('');
      setHookDiag(null);
      setStateDiff(null);
      setComplianceResult(null);
      return;
    }
    setEditTitle(activeEpisode.title);
    setEditSynopsis(activeEpisode.synopsis);
    setEditHook(activeEpisode.hookText);
    setEditScript(activeEpisode.scriptText);
    setEditThumb(activeEpisode.thumbnailTitle);
    setHookDiag(activeEpisode.hookJson);
    setComplianceResult(null);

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
        description: err instanceof Error ? err.message : 'Lỗi API PATCH /api/episodes.',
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
      pushToast({ tone: 'info', title: 'Đã xóa kênh khỏi thư viện' });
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
      if (selectedEpisodeId === episodeId) {
        setSelectedEpisodeId('');
      }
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
      pushToast({
        tone: res.score >= 75 ? 'success' : 'warning',
        title: `Hook Doctor chấm ${res.score}/100`,
        description: `${res.wordCountFirst3s} từ (~${res.estimatedSecondsAt140Wpm.toFixed(1)}s) · ${res.variants.length} biến thể A/B sẵn sàng Apply.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không thể chẩn đoán Hook',
        description: err instanceof Error ? err.message : 'Lỗi API /api/ai/hooks/diagnose.',
      });
    } finally {
      setDiagnosingHook(false);
    }
  };

  const handleApplyHookVariant = async (variantId: string, text: string): Promise<void> => {
    if (!activeEpisode) return;
    setApplyingVariantId(variantId);
    try {
      await api.applyHook({
        episodeId: activeEpisode.id,
        hookText: text,
        variantId,
      });
      setEditHook(text);
      await refreshChannels();
      pushToast({
        tone: 'success',
        title: 'Đã áp dụng biến thể Hook mới',
        description: 'Hook của tập đã cập nhật vào SQLite.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Áp dụng Hook thất bại',
        description: err instanceof Error ? err.message : 'Lỗi API /api/ai/hooks/apply.',
      });
    } finally {
      setApplyingVariantId(null);
    }
  };

  const handleComplianceAudit = async (): Promise<void> => {
    if (!activeEpisode || !activeSeries || !activeChannel) return;
    setAuditingCompliance(true);
    try {
      const previousEpisodeScripts = activeSeries.episodes
        .filter((e) => e.id !== activeEpisode.id && e.scriptText.trim().length > 0)
        .map((e) => ({ id: e.id, scriptText: e.scriptText }));

      const res = await api.auditCompliance({
        episodeId: activeEpisode.id,
        seriesId: activeSeries.id,
        caseId: activeSeries.defaultCaseId,
        platform: activeChannel.targetPlatform,
        title: activeEpisode.title,
        scriptText: editScript,
        thumbnailText: editThumb,
        languageCode: activeChannel.language,
        regionCode: 'VN',
        privacyStatus: 'private',
        commercialDisclosure: {
          isCommercialAd: activeSeries.defaultCaseId === 'C3',
          brandContentToggle: activeSeries.defaultCaseId === 'C3',
          hasAdHashtag: activeSeries.defaultCaseId === 'C3',
          containsSyntheticMedia: true,
          isAigc: true,
          testimonialStyle: activeSeries.defaultCaseId === 'C3' ? 'honest_product_demo' : 'editorial_story',
          ymylCategory: 'none',
        },
        usesFlowUiRender: false,
        targetMarketVietnam: true,
        centerSafeFraming: activeSeries.centerSafeFraming,
        audioMode: activeSeries.audioMode,
        previousEpisodeScripts,
      });
      setComplianceResult(res);
      pushToast({
        tone: res.passed ? 'success' : 'warning',
        title: res.passed
          ? `Anti-Slop & Compliance ĐẠT (Originality ${res.antiSlop.originalityScore.toFixed(0)}%)`
          : `Phát hiện ${res.flags.blockedReasons.length} vi phạm cần sửa`,
        description: `Trùng lặp N-gram tối đa: ${res.antiSlop.maxJaccardOverlapPct}%`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Kiểm định Anti-Slop thất bại',
        description: err instanceof Error ? err.message : 'Lỗi API /api/ai/compliance/audit.',
      });
    } finally {
      setAuditingCompliance(false);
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
      pushToast({
        tone: 'success',
        title: `Đã tạo Tập ${ep.episodeNumber} — tự động kế thừa State[N-1]`,
        description: 'Sổ cái cốt truyện đã nối tiếp từ state_out tập trước.',
      });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Tạo tập mới thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  const tuning = activeSeries?.nextEpisodeTuning;

  return (
    <div className="w-full space-y-6 font-sans text-[#0F172A]">
      {/* Post-Mortem Tuning Banner (reads series.next_episode_tuning_json) */}
      {tuning && (
        <div className="glass-card border-l-4 border-l-[#0EA5E9] p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]">
                <TrendingUp className="h-5 w-5" />
              </div>
              <div className="space-y-1.5">
                <h3 className="font-display text-[1.125rem] font-bold text-[#0F172A]">
                  Vòng lặp Post-Mortem Tuning đang hoạt động cho Series &ldquo;{activeSeries?.title}&rdquo;
                </h3>
                <p className="text-[15px] leading-relaxed text-[#475569]">
                  <strong className="text-[#0F172A]">Điều chỉnh Hook:</strong> {tuning.hookPacingAdjustment} ·{' '}
                  <strong className="text-[#0F172A]">Tiêu đề:</strong> {tuning.titleDirective} ·{' '}
                  <strong className="text-[#0F172A]">Thumbnail:</strong> {tuning.thumbnailDirective}
                </p>
                {tuning.actionItems.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {tuning.actionItems.map((item, i) => (
                      <span
                        key={i}
                        className="rounded-[6px] border border-[#BAE6FD] bg-[#F0F9FF] px-3 py-1 text-[13.5px] font-semibold text-[#0369A1]"
                      >
                        {item}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <span className="shrink-0 rounded-[8px] border border-[#BAE6FD] bg-[#F0F9FF] px-3.5 py-1.5 font-mono text-sm font-bold text-[#0369A1] tabular-nums">
              Hook ≤ {tuning.targetHookWordsMax} từ/3s
            </span>
          </div>
        </div>
      )}

      {/* Main Full-Width Grid: Left 4-col Tree | Right 8-col Episode Workbench + Hook Doctor & State Diff */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left: Channel -> Series -> Episodes Tree */}
        <aside className="glass-card flex flex-col space-y-5 p-6 xl:col-span-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
            <h2 className="flex items-center gap-2.5 font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                <Tv className="h-5 w-5" />
              </span>
              <span>Kênh → Series → Tập</span>
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setCreateMode(createMode === 'channel' ? 'none' : 'channel')}
                className="btn-secondary min-h-[38px] whitespace-nowrap px-3 py-1.5 text-[14px]"
              >
                + Kênh
              </button>
              <button
                type="button"
                disabled={!activeChannel}
                onClick={() => setCreateMode(createMode === 'series' ? 'none' : 'series')}
                className="btn-secondary min-h-[38px] whitespace-nowrap px-3 py-1.5 text-[14px]"
              >
                + Series
              </button>
              <button
                type="button"
                disabled={!activeSeries}
                onClick={() => setCreateMode(createMode === 'episode' ? 'none' : 'episode')}
                className="btn-primary min-h-[38px] whitespace-nowrap px-3.5 py-1.5 text-[14px]"
              >
                + Tập mới
              </button>
            </div>
          </div>

          {/* Inline Create Forms */}
          {createMode === 'channel' && (
            <form
              onSubmit={handleCreateChannel}
              className="space-y-3 rounded-[12px] border border-[#FED7AA] bg-white/95 p-4 shadow-sm"
            >
              <div className="font-display text-[1.125rem] font-bold text-[#0F172A]">
                Tạo kênh truyền thông mới
              </div>
              <input
                type="text"
                required
                value={newChName}
                onChange={(e) => setNewChName(e.target.value)}
                placeholder="Tên kênh (VD: Khám Phá Vũ Trụ 360)"
                className="input-control min-h-[42px] w-full px-3.5 py-2 text-[15px]"
              />
              <input
                type="text"
                required
                value={newChNiche}
                onChange={(e) => setNewChNiche(e.target.value)}
                placeholder="Ngách nội dung"
                className="input-control min-h-[42px] w-full px-3.5 py-2 text-[15px]"
              />
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={newChCase}
                  onChange={(e) => setNewChCase(e.target.value as CaseId)}
                  className="input-control min-h-[42px] px-2.5 py-2 font-mono text-[14px]"
                >
                  {(['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] as CaseId[]).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  value={newChAspect}
                  onChange={(e) => setNewChAspect(e.target.value as AspectRatio)}
                  className="input-control min-h-[42px] px-2.5 py-2 font-mono text-[14px]"
                >
                  <option value="9:16">9:16</option>
                  <option value="16:9">16:9</option>
                </select>
                <select
                  value={newChPlatform}
                  onChange={(e) => setNewChPlatform(e.target.value as PlatformType)}
                  className="input-control min-h-[42px] px-2.5 py-2 font-mono text-[14px]"
                >
                  <option value="youtube_shorts">YT Shorts</option>
                  <option value="youtube_long">YT Long</option>
                  <option value="tiktok">TikTok</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCreateMode('none')}
                  className="btn-secondary min-h-[40px] px-3.5 py-2 text-[14.5px]"
                >
                  Hủy
                </button>
                <button type="submit" className="btn-primary min-h-[40px] px-4 py-2 text-[14.5px]">
                  Tạo kênh
                </button>
              </div>
            </form>
          )}

          {createMode === 'series' && activeChannel && (
            <form
              onSubmit={handleCreateSeries}
              className="space-y-3 rounded-[12px] border border-[#FED7AA] bg-white/95 p-4 shadow-sm"
            >
              <div className="font-display text-[1.125rem] font-bold text-[#0F172A]">
                Tạo Series mới trong {activeChannel.name}
              </div>
              <input
                type="text"
                required
                value={newSerTitle}
                onChange={(e) => setNewSerTitle(e.target.value)}
                placeholder="Tên Series / Mùa mới"
                className="input-control min-h-[42px] w-full px-3.5 py-2 text-[15px]"
              />
              <textarea
                rows={2}
                value={newSerPremise}
                onChange={(e) => setNewSerPremise(e.target.value)}
                placeholder="Tóm tắt tiền đề cốt truyện..."
                className="input-control w-full px-3.5 py-2.5 text-[15px]"
              />
              <select
                value={newSerAudio}
                onChange={(e) => setNewSerAudio(e.target.value as AudioMode)}
                className="input-control min-h-[42px] w-full px-3.5 py-2 font-mono text-[14px]"
              >
                <option value="voiceover_first">voiceover_first (TTS tiếng Việt)</option>
                <option value="native_dialogue_hero">native_dialogue_hero (≤6s)</option>
                <option value="lyria_bpm_grid">lyria_bpm_grid</option>
              </select>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCreateMode('none')}
                  className="btn-secondary min-h-[40px] px-3.5 py-2 text-[14.5px]"
                >
                  Hủy
                </button>
                <button type="submit" className="btn-primary min-h-[40px] px-4 py-2 text-[14.5px]">
                  Tạo Series
                </button>
              </div>
            </form>
          )}

          {createMode === 'episode' && activeSeries && (
            <form
              onSubmit={handleCreateEpisode}
              className="space-y-3 rounded-[12px] border border-[#A7F3D0] bg-white/95 p-4 shadow-sm"
            >
              <div className="font-display text-[1.125rem] font-bold text-[#047857]">
                Tạo Tập mới (tự động kế thừa State[N-1])
              </div>
              <input
                type="text"
                required
                value={newEpTitle}
                onChange={(e) => setNewEpTitle(e.target.value)}
                placeholder="Tiêu đề Tập (VD: Tập 3: Hầm Ngầm Đáy Sông)"
                className="input-control min-h-[42px] w-full px-3.5 py-2 text-[15px]"
              />
              <input
                type="text"
                value={newEpHook}
                onChange={(e) => setNewEpHook(e.target.value)}
                placeholder="Hook 3 giây đầu (≤12 từ)..."
                className="input-control min-h-[42px] w-full px-3.5 py-2 text-[15px]"
              />
              <textarea
                rows={2}
                value={newEpScript}
                onChange={(e) => setNewEpScript(e.target.value)}
                placeholder="Kịch bản sơ bộ..."
                className="input-control w-full px-3.5 py-2.5 text-[15px]"
              />
              <input
                type="text"
                value={newEpThumb}
                onChange={(e) => setNewEpThumb(e.target.value)}
                placeholder="Chữ trên Thumbnail (≤4 từ)"
                className="input-control min-h-[42px] w-full px-3.5 py-2 text-[15px]"
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCreateMode('none')}
                  className="btn-secondary min-h-[40px] px-3.5 py-2 text-[14.5px]"
                >
                  Hủy
                </button>
                <button type="submit" className="btn-primary min-h-[40px] px-4 py-2 text-[14.5px]">
                  <Plus className="h-4 w-4" /> Tạo &amp; Nối State
                </button>
              </div>
            </form>
          )}

          {/* Channel / Series / Episode Matrix */}
          <div className="space-y-4">
            {channels.length === 0 ? (
              <div className="rounded-[12px] border border-dashed border-[#CBD5E1] bg-white/80 p-6 text-center">
                <div className="font-display text-lg font-bold text-[#0F172A]">
                  Workspace đang trống (0 kênh)
                </div>
                <p className="mt-1.5 text-[14.5px] leading-relaxed text-[#475569]">
                  Bấm <strong>+ Kênh</strong> ở trên để tạo thủ công hoặc mở <strong>AI Tạo Phim</strong> để AI tự tạo trọn bộ Kênh, Series, Visual Bible và Tập 1.
                </p>
                <button
                  type="button"
                  onClick={() => navigateTo('/autopilot')}
                  className="btn-primary mt-4 min-h-[42px] px-4 py-2 text-[14.5px]"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>Mở AI Tạo Phim</span>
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
                    className={`rounded-[12px] border p-4 transition-all ${
                      chActive
                        ? 'border-[#FF5A1F] bg-white/95 shadow-sm ring-1 ring-[#FF5A1F]/20'
                        : 'border-[#E2E8F0] bg-white/70 hover:border-[#FDBA74] hover:bg-white/95'
                    }`}
                  >
                    {isEditingCh ? (
                      <div className="space-y-2.5 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/50 p-3">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold text-[#C2410C]">Sửa thông tin Kênh</span>
                          <button
                            type="button"
                            onClick={() => setEditingChannelId(null)}
                            className="cursor-pointer rounded p-1 text-[#64748B] hover:bg-white"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                        <input
                          type="text"
                          value={editChName}
                          onChange={(e) => setEditChName(e.target.value)}
                          className="input-control min-h-[38px] w-full text-[14.5px] font-bold"
                          placeholder="Tên kênh"
                        />
                        <input
                          type="text"
                          value={editChNiche}
                          onChange={(e) => setEditChNiche(e.target.value)}
                          className="input-control min-h-[38px] w-full text-[14px]"
                          placeholder="Ngách nội dung"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={editChCase}
                            onChange={(e) => setEditChCase(e.target.value as CaseId)}
                            className="input-control min-h-[38px] px-2 font-mono text-[13.5px]"
                          >
                            {(['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] as CaseId[]).map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                          <select
                            value={editChAspect}
                            onChange={(e) => setEditChAspect(e.target.value as AspectRatio)}
                            className="input-control min-h-[38px] px-2 font-mono text-[13.5px]"
                          >
                            <option value="9:16">9:16</option>
                            <option value="16:9">16:9</option>
                          </select>
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingChannelId(null)}
                            className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]"
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSaveChannel(ch.id)}
                            className="btn-primary min-h-[36px] px-3.5 py-1 text-[13.5px]"
                          >
                            Lưu
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedChannelId(ch.id);
                            if (ch.series[0]) {
                              setSelectedSeriesId(ch.series[0].id);
                              setSelectedEpisodeId(ch.series[0].episodes[0]?.id ?? '');
                            } else {
                              setSelectedSeriesId('');
                              setSelectedEpisodeId('');
                            }
                          }}
                          className="min-w-0 flex-1 cursor-pointer text-left"
                        >
                          <div className="truncate font-display text-[1.125rem] font-bold text-[#0F172A]">
                            {ch.name}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[14px] text-[#475569]">
                            <span className="truncate">{ch.niche}</span>
                            <span className="rounded-[5px] border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                              {ch.defaultCaseId} · {ch.defaultAspectRatio}
                            </span>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => startEditChannel(ch)}
                            title="Sửa kênh"
                            className="cursor-pointer rounded-[7px] p-1.5 text-[#64748B] transition-colors hover:bg-[#FFF7ED] hover:text-[#C2410C]"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          {confirmDeleteKey === chDelKey ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeleteChannel(ch.id)}
                                className="cursor-pointer rounded-[6px] bg-[#DC2626] px-2 py-1 text-[13px] font-bold text-white"
                              >
                                Xóa
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteKey(null)}
                                className="cursor-pointer rounded-[6px] border border-[#E2E8F0] bg-white px-2 py-1 text-[13px]"
                              >
                                Hủy
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(chDelKey)}
                              title="Xóa kênh"
                              className="cursor-pointer rounded-[7px] p-1.5 text-[#64748B] transition-colors hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {ch.series.length === 0 && (
                      <div className="mt-3 rounded-[8px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-[13.5px] text-[#64748B]">
                        Kênh này chưa có Series — bấm <strong>+ Series</strong> ở trên để tạo.
                      </div>
                    )}

                    {ch.series.map((ser) => {
                      const isEditingSer = editingSeriesId === ser.id;
                      const serDelKey = `ser:${ser.id}`;
                      return (
                        <div key={ser.id} className="mt-3.5 space-y-2 border-t border-[#E2E8F0] pt-3">
                          {isEditingSer ? (
                            <div className="space-y-2 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/50 p-3">
                              <input
                                type="text"
                                value={editSerTitle}
                                onChange={(e) => setEditSerTitle(e.target.value)}
                                className="input-control min-h-[36px] w-full text-[14px] font-bold"
                                placeholder="Tên Series"
                              />
                              <textarea
                                rows={2}
                                value={editSerPremise}
                                onChange={(e) => setEditSerPremise(e.target.value)}
                                className="input-control w-full text-[13.5px]"
                                placeholder="Tiền đề cốt truyện..."
                              />
                              <select
                                value={editSerAudio}
                                onChange={(e) => setEditSerAudio(e.target.value as AudioMode)}
                                className="input-control min-h-[36px] w-full font-mono text-[13px]"
                              >
                                <option value="voiceover_first">voiceover_first</option>
                                <option value="native_dialogue_hero">native_dialogue_hero</option>
                                <option value="lyria_bpm_grid">lyria_bpm_grid</option>
                                <option value="silent_broll_music">silent_broll_music</option>
                              </select>
                              <div className="flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingSeriesId(null)}
                                  className="btn-secondary min-h-[34px] px-2.5 py-1 text-[13px]"
                                >
                                  Hủy
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleSaveSeries(ser.id)}
                                  className="btn-primary min-h-[34px] px-3 py-1 text-[13px]"
                                >
                                  Lưu
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedChannelId(ch.id);
                                  setSelectedSeriesId(ser.id);
                                  setSelectedEpisodeId(ser.episodes[0]?.id ?? '');
                                }}
                                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-[15px] font-bold text-[#C2410C] hover:text-[#EA580C]"
                              >
                                <Layers className="h-4 w-4 shrink-0" />
                                <span className="truncate">{ser.title}</span>
                                <span className="shrink-0 font-mono text-[13px] font-semibold text-[#475569] tabular-nums">
                                  ({ser.episodes.length} tập)
                                </span>
                              </button>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    navigateTo('/autopilot', {
                                      mode: 'next_episode',
                                      seriesId: ser.id,
                                    })
                                  }
                                  title="Dùng AI viết tiếp Tập N+1 cho Series này"
                                  className="cursor-pointer rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2 py-1 text-[13px] font-bold text-[#C2410C] transition-colors hover:bg-[#FFEDD5]"
                                >
                                  +AI Tập {ser.episodes.length + 1}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => startEditSeries(ser)}
                                  title="Sửa Series"
                                  className="cursor-pointer rounded-[6px] p-1 text-[#64748B] hover:bg-[#FFF7ED] hover:text-[#C2410C]"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                {confirmDeleteKey === serDelKey ? (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteSeries(ser.id)}
                                    className="cursor-pointer rounded-[6px] bg-[#DC2626] px-2 py-0.5 text-[13px] font-bold text-white"
                                  >
                                    Xóa?
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteKey(serDelKey)}
                                    title="Xóa Series"
                                    className="cursor-pointer rounded-[6px] p-1 text-[#64748B] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                                  >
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
                                  className={`flex min-h-[44px] items-center justify-between gap-2 rounded-[8px] border px-2.5 py-1.5 text-[14.5px] transition-colors ${
                                    epActive
                                      ? 'border-[#FED7AA] bg-[#FFF7ED] font-bold text-[#0F172A] shadow-[inset_3px_0_0_#FF5A1F]'
                                      : 'border-transparent bg-transparent text-[#475569] hover:bg-[#FFF7ED]/70 hover:text-[#0F172A]'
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
                                      <span className="mr-2 font-mono text-[13px] font-bold text-[#C2410C] tabular-nums">
                                        E{String(ep.episodeNumber).padStart(2, '0')}
                                      </span>
                                      {ep.title}
                                    </span>
                                    <span
                                      className={`shrink-0 rounded-[6px] border px-2 py-0.5 font-mono text-[13px] font-semibold ${
                                        ep.stateOut
                                          ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                                          : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]'
                                      }`}
                                    >
                                      {ep.stateOut ? 'State✓' : ep.status}
                                    </span>
                                  </button>
                                  {confirmDeleteKey === epDelKey ? (
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteEpisode(ep.id)}
                                      className="shrink-0 cursor-pointer rounded-[6px] bg-[#DC2626] px-2 py-0.5 text-[13px] font-bold text-white"
                                    >
                                      Xóa
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteKey(epDelKey)}
                                      title="Xóa tập này"
                                      className="shrink-0 cursor-pointer rounded-[6px] p-1 text-[#64748B] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                                    >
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

        {/* Right: Episode Editor + Hook Doctor & State Graph Diff side-by-side */}
        <div className="space-y-6 xl:col-span-8">
          {!activeEpisode ? (
            <div className="glass-card space-y-4 p-10 text-center text-[15px] text-[#475569]">
              <div>
                {activeSeries
                  ? `Series "${activeSeries.title}" chưa có tập nào. Hãy tạo Tập 1 bằng AI hoặc bấm "+ Tập mới" bên trái.`
                  : activeChannel
                    ? `Kênh "${activeChannel.name}" chưa có Series nào. Bấm "+ Series" ở cột trái hoặc dùng AI Tạo Phim.`
                    : 'Chọn 1 tập ở cột bên trái để xem Sổ cái State Graph và chạy 3-Second Hook Doctor.'}
              </div>
              {activeSeries && (
                <button
                  type="button"
                  onClick={() =>
                    navigateTo('/autopilot', {
                      mode: 'next_episode',
                      seriesId: activeSeries.id,
                    })
                  }
                  className="btn-primary min-h-[42px] px-5 py-2 text-[14.5px]"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>AI Viết Tiếp Tập 1 Cho Series Này</span>
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Episode Script & Hook Workbench */}
              <section className="glass-card space-y-5 p-6">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-1 font-mono text-sm font-bold text-[#C2410C] tabular-nums">
                        Tập {activeEpisode.episodeNumber}
                      </span>
                      <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
                        {activeEpisode.title}
                      </h2>
                    </div>
                    <p className="mt-1.5 text-[15px] text-[#475569]">
                      {activeChannel?.name} · {activeSeries?.title} · Audio:{' '}
                      <span className="font-mono text-sm font-semibold text-[#0F172A]">
                        {activeSeries?.audioMode}
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {activeSeries && (
                      <button
                        type="button"
                        onClick={() =>
                          navigateTo('/autopilot', {
                            mode: 'next_episode',
                            seriesId: activeSeries.id,
                          })
                        }
                        className="btn-secondary min-h-[42px] shrink-0 whitespace-nowrap border-[#FED7AA] bg-[#FFF7ED] px-4 py-2 text-[14.5px] text-[#C2410C]"
                      >
                        <Sparkles className="h-4 w-4 text-[#EA580C]" />
                        <span>AI Viết Tiếp Tập {activeSeries.episodes.length + 1}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={auditingCompliance}
                      onClick={() => void handleComplianceAudit()}
                      className="btn-secondary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
                    >
                      <ShieldCheck className="h-4 w-4" />
                      <span>{auditingCompliance ? 'Đang kiểm...' : 'Kiểm Anti-Slop & FTC'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingEpisode}
                      onClick={() => void handleSaveEpisode()}
                      className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
                    >
                      <Save className="h-4 w-4" />
                      <span>{savingEpisode ? 'Đang lưu...' : 'Lưu tập'}</span>
                    </button>
                  </div>
                </div>

                {/* Editable Episode Title & Synopsis */}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-[15px] font-semibold text-[#0F172A]">
                      Tiêu đề Tập {activeEpisode.episodeNumber}
                    </label>
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="input-control min-h-[44px] w-full px-4 py-2.5 text-[15px] font-semibold"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[15px] font-semibold text-[#0F172A]">
                      Tóm tắt / Cliffhanger (Synopsis)
                    </label>
                    <input
                      type="text"
                      value={editSynopsis}
                      onChange={(e) => setEditSynopsis(e.target.value)}
                      placeholder="Tóm tắt ngắn diễn biến chính hoặc câu chốt mở tập sau..."
                      className="input-control min-h-[44px] w-full px-4 py-2.5 text-[15px]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div className="md:col-span-2">
                    <label className="mb-2 block text-[15px] font-semibold text-[#0F172A]">
                      Hook 3 giây đầu (Mục tiêu ≤12 từ @140wpm, hành động 0.0s, open-loop)
                    </label>
                    <div className="flex flex-wrap gap-2.5 sm:flex-nowrap">
                      <input
                        type="text"
                        value={editHook}
                        onChange={(e) => setEditHook(e.target.value)}
                        className="input-control min-h-[44px] flex-1 px-4 py-2.5 text-[15px]"
                      />
                      <button
                        type="button"
                        disabled={diagnosingHook}
                        onClick={() => void handleDiagnoseHook()}
                        className="btn-primary min-h-[44px] shrink-0 whitespace-nowrap px-4 py-2.5 text-[15px]"
                      >
                        <Sparkles className="h-4 w-4" />
                        <span>{diagnosingHook ? 'Đang chấm...' : 'Hook Doctor'}</span>
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="mb-2 block text-[15px] font-semibold text-[#0F172A]">
                      Chữ Thumbnail Mobile (≤4 từ)
                    </label>
                    <input
                      type="text"
                      value={editThumb}
                      onChange={(e) => setEditThumb(e.target.value)}
                      className="input-control min-h-[44px] w-full px-4 py-2.5 font-mono text-[15px] font-bold text-[#C2410C]"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-2 block text-[15px] font-semibold text-[#0F172A]">
                    Kịch bản / Lời bình Tập {activeEpisode.episodeNumber}
                  </label>
                  <textarea
                    rows={5}
                    value={editScript}
                    onChange={(e) => setEditScript(e.target.value)}
                    className="input-control w-full px-4 py-3 text-[15px] leading-relaxed text-[#0F172A]"
                  />
                </div>

                {/* Anti-Slop N-gram & FTC/YMYL Audit Report */}
                {complianceResult && (
                  <div
                    className={`rounded-[12px] border p-4 text-[15px] ${
                      complianceResult.passed
                        ? 'border-[#A7F3D0] bg-[#ECFDF5]/90'
                        : 'border-[#FECACA] bg-[#FEF2F2]/90'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="flex items-center gap-2 font-bold text-[#0F172A]">
                        {complianceResult.passed ? (
                          <ShieldCheck className="h-5 w-5 text-[#047857]" />
                        ) : (
                          <ShieldAlert className="h-5 w-5 text-[#DC2626]" />
                        )}
                        Kết quả Anti-Slop N-gram &amp; Compliance 2026
                      </span>
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[13.5px] font-bold tabular-nums">
                        <span className="rounded-[6px] border border-[#A7F3D0] bg-white px-2.5 py-1 text-[#047857]">
                          Originality: {complianceResult.antiSlop.originalityScore.toFixed(1)}%
                        </span>
                        <span className="rounded-[6px] border border-[#FED7AA] bg-white px-2.5 py-1 text-[#C2410C]">
                          Jaccard 3-gram: {complianceResult.antiSlop.maxJaccardOverlapPct}%
                        </span>
                        <span className="rounded-[6px] border border-[#BAE6FD] bg-white px-2.5 py-1 text-[#0369A1]">
                          Thumb: {complianceResult.flags.thumbnailWordCount} từ
                        </span>
                      </div>
                    </div>
                    {complianceResult.issues.length > 0 && (
                      <div className="mt-3 space-y-2">
                        {complianceResult.issues.map((iss, idx) => (
                          <div
                            key={idx}
                            className="rounded-[10px] border border-[#E2E8F0] bg-white/95 px-3.5 py-2.5 text-[14px]"
                          >
                            <span className="font-mono font-bold text-[#C2410C]">[{iss.code}]</span>{' '}
                            <span className="text-[#0F172A]">{iss.message}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Side-by-Side 2xl Stage: Hook Doctor & Episode State Graph Diff */}
              <div className={`grid grid-cols-1 gap-6 ${hookDiag ? '2xl:grid-cols-2' : ''}`}>
                {/* 3-Second Hook & Retention Doctor Panel */}
                {hookDiag && (
                  <section className="glass-card flex flex-col space-y-5 p-6">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                      <div className="flex items-center gap-3.5">
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] font-mono text-lg font-bold text-[#C2410C] tabular-nums">
                          {hookDiag.score}
                        </div>
                        <div>
                          <h3 className="font-display text-[1.125rem] font-bold text-[#0F172A]">
                            3-Second Hook &amp; Retention Doctor
                          </h3>
                          <div className="mt-1 flex flex-wrap items-center gap-2.5 font-mono text-[13.5px] text-[#475569] tabular-nums">
                            <span>{hookDiag.wordCountFirst3s} từ / 3s</span>
                            <span>· ~{hookDiag.estimatedSecondsAt140Wpm.toFixed(1)}s @140wpm</span>
                            <span
                              className={
                                hookDiag.hasActionAtZeroSec
                                  ? 'font-bold text-[#047857]'
                                  : 'font-bold text-[#C2410C]'
                              }
                            >
                              {hookDiag.hasActionAtZeroSec ? '✓ Hành động 0.0s' : '✗ Thiếu hành động 0.0s'}
                            </span>
                            <span
                              className={
                                hookDiag.hasOpenLoop
                                  ? 'font-bold text-[#047857]'
                                  : 'font-bold text-[#C2410C]'
                              }
                            >
                              {hookDiag.hasOpenLoop ? '✓ Có Open-Loop' : '✗ Thiếu Open-Loop'}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {hookDiag.issues.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {hookDiag.issues.map((issue, i) => (
                          <span
                            key={i}
                            className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-1 text-[13.5px] font-semibold text-[#C2410C]"
                          >
                            <AlertTriangle className="h-4 w-4 shrink-0 text-[#EA580C]" />
                            {issue}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* 4 A/B Hook Variants with 1-Click Apply */}
                    <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 2xl:grid-cols-1">
                      {hookDiag.variants.map((variant) => (
                        <div
                          key={variant.id}
                          className="flex flex-col rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4 transition-all hover:border-[#FDBA74] hover:bg-white"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                              {variant.angle}
                            </span>
                            <span className="font-mono text-sm font-bold text-[#047857] tabular-nums">
                              ~{variant.expectedScore}/100 · {variant.estimatedWords} từ
                            </span>
                          </div>
                          <p className="mt-2.5 text-[15px] font-semibold leading-relaxed text-[#0F172A]">
                            &ldquo;{variant.text}&rdquo;
                          </p>
                          <p className="mt-1.5 text-[14px] text-[#475569]">
                            Hình 0.0s: {variant.visualCue}
                          </p>
                          <button
                            type="button"
                            disabled={applyingVariantId === variant.id}
                            onClick={() => void handleApplyHookVariant(variant.id, variant.text)}
                            className="btn-secondary mt-3 min-h-[40px] self-end px-3.5 py-1.5 text-[14px]"
                          >
                            <Zap className="h-4 w-4 text-[#EA580C]" />
                            <span>
                              {applyingVariantId === variant.id ? 'Đang áp dụng...' : 'Apply Hook này'}
                            </span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Episode State Graph Diff (state_in vs state_out) + Hook & Cliffhanger Ledger */}
                <section className="glass-card flex flex-col space-y-5 p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                    <div className="flex items-center gap-2.5">
                      <GitCompare className="h-5 w-5 text-[#EA580C]" />
                      <h3 className="font-display text-[1.125rem] font-bold text-[#0F172A]">
                        Episode State Graph Diff (State[N-1] → State[N])
                      </h3>
                    </div>
                    <span
                      className={`rounded-[6px] border px-3 py-1 font-mono text-[13px] font-bold ${
                        activeEpisode.stateOut
                          ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                          : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]'
                      }`}
                    >
                      {activeEpisode.stateOut ? 'Đã commit State[N]' : 'Chưa commit (chờ Gate 3)'}
                    </span>
                  </div>

                  {/* Side-by-side (or stacked in 2xl dual-panel) State In vs State Out */}
                  <div className={`grid grid-cols-1 gap-4 ${hookDiag ? '' : 'md:grid-cols-2'}`}>
                    <div className="rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4">
                      <div className="font-mono text-[13.5px] font-bold text-[#0369A1]">
                        STATE_IN (Kế thừa từ Tập {activeEpisode.stateIn.episodeNumber})
                      </div>
                      <p className="mt-2 text-[15px] leading-relaxed text-[#475569]">
                        {activeEpisode.stateIn.worldStateSummary}
                      </p>
                      {activeEpisode.stateIn.characters.length > 0 && (
                        <div className="mt-3 space-y-2">
                          {activeEpisode.stateIn.characters.map((ch, i) => (
                            <div
                              key={i}
                              className="rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-[14px]"
                            >
                              <div className="font-bold text-[#0F172A]">
                                {ch.name} · {ch.location}
                              </div>
                              <div className="mt-0.5 text-[#475569]">Trang phục: {ch.wardrobe}</div>
                              <div className="text-[#475569]">Tình trạng: {ch.physicalCondition}</div>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="mt-3 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] p-3 text-[14px] text-[#C2410C]">
                        <strong>Cliffhanger đầu vào:</strong> {activeEpisode.stateIn.cliffhangerHook || '—'}
                      </div>
                    </div>

                    <div className="rounded-[12px] border border-[#A7F3D0] bg-white/90 p-4">
                      <div className="font-mono text-[13.5px] font-bold text-[#047857]">
                        STATE_OUT (Đầu ra Tập {activeEpisode.episodeNumber})
                      </div>
                      {activeEpisode.stateOut ? (
                        <>
                          <p className="mt-2 text-[15px] leading-relaxed text-[#0F172A]">
                            {activeEpisode.stateOut.worldStateSummary}
                          </p>
                          {activeEpisode.stateOut.characters.length > 0 && (
                            <div className="mt-3 space-y-2">
                              {activeEpisode.stateOut.characters.map((ch, i) => (
                                <div
                                  key={i}
                                  className="rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5]/65 p-3 text-[14px]"
                                >
                                  <div className="font-bold text-[#0F172A]">
                                    {ch.name} · {ch.location}
                                  </div>
                                  <div className="mt-0.5 text-[#475569]">Trang phục: {ch.wardrobe}</div>
                                  <div className="text-[#475569]">Tình trạng: {ch.physicalCondition}</div>
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="mt-3 rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5] p-3 text-[14px] text-[#047857]">
                            <strong>Cliffhanger mở Tập {activeEpisode.episodeNumber + 1}:</strong>{' '}
                            {activeEpisode.stateOut.cliffhangerHook || '—'}
                          </div>
                        </>
                      ) : (
                        <div className="mt-4 rounded-[10px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-5 text-center text-[14.5px] leading-relaxed text-[#475569]">
                          State[N] chỉ được commit vào Series sau khi hoàn tất chạy Workflow &amp; duyệt Gate 3 để không làm hỏng mạch truyện các tập sau.
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Structured Diff Rows */}
                  {stateDiff && stateDiff.diffs.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-[15px] font-bold text-[#0F172A]">
                        Bảng biến thiên cốt truyện (
                        <span className="font-mono tabular-nums">{stateDiff.diffs.length}</span> thay đổi)
                      </div>
                      <div className="divide-y divide-[#E2E8F0] overflow-hidden rounded-[10px] border border-[#E2E8F0] bg-white/90">
                        {stateDiff.diffs.map((d, i) => (
                          <div
                            key={i}
                            className="grid grid-cols-1 gap-2 px-4 py-3 text-[14px] transition-colors hover:bg-[#FFF7ED]/50 sm:grid-cols-12"
                          >
                            <span className="font-mono font-bold text-[#C2410C] sm:col-span-3">
                              {d.field}
                            </span>
                            <span className="text-[#475569] sm:col-span-4">{d.before || '—'}</span>
                            <span className="flex items-center gap-1.5 font-semibold text-[#047857] sm:col-span-5">
                              <ArrowRight className="h-4 w-4 shrink-0 text-[#475569]" />
                              <span>{d.after || '—'}</span>
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Series Hook & Cliffhanger Ledger across episodes */}
                  {activeSeries && activeSeries.episodes.length > 0 && (
                    <div className="border-t border-[#E2E8F0] pt-4">
                      <div className="mb-2.5 flex items-center gap-2 text-[15px] font-bold text-[#0F172A]">
                        <Activity className="h-4 w-4 text-[#EA580C]" />
                        <span>Sổ cái Hook &amp; Cliffhanger xuyên suốt Series</span>
                      </div>
                      <div className="divide-y divide-[#E2E8F0] overflow-hidden rounded-[10px] border border-[#E2E8F0] bg-white/90">
                        {activeSeries.episodes.map((ep) => (
                          <div
                            key={ep.id}
                            className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 text-[14.5px] transition-colors hover:bg-[#FFF7ED]/50"
                          >
                            <div>
                              <span className="mr-2 font-mono text-[13.5px] font-bold text-[#C2410C] tabular-nums">
                                E{String(ep.episodeNumber).padStart(2, '0')}
                              </span>
                              <span className="font-semibold text-[#0F172A]">
                                {ep.hookText || '(Chưa có Hook)'}
                              </span>
                            </div>
                            <span className="flex items-center gap-1.5 text-[14px] font-semibold text-[#C2410C]">
                              {ep.stateOut?.cliffhangerHook ? (
                                <>
                                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#10B981]" />
                                  <span className="truncate">{ep.stateOut.cliffhangerHook}</span>
                                </>
                              ) : (
                                <span className="font-normal text-[#475569]">Chờ chốt cliffhanger</span>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
