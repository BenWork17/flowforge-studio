import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  GitCompare,
  Layers,
  Plus,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Tv,
  Zap,
} from 'lucide-react';
import type {
  AspectRatio,
  AudioMode,
  CaseId,
  ComplianceAuditResult,
  Episode,
  EpisodeStateDiffResponse,
  HookDiagnosis,
  PlatformType,
} from '@shared/index';
import { api } from '@/lib/api';
import { useStudioStore } from '@/lib/store';

export function ChannelsPage(): React.ReactElement {
  const channels = useStudioStore((s) => s.channels);
  const refreshChannels = useStudioStore((s) => s.refreshChannels);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [selectedChannelId, setSelectedChannelId] = useState<string>('');
  const [selectedSeriesId, setSelectedSeriesId] = useState<string>('');
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>('');

  // Editable episode draft
  const [editHook, setEditHook] = useState('');
  const [editScript, setEditScript] = useState('');
  const [editThumb, setEditThumb] = useState('');
  const [savingEpisode, setSavingEpisode] = useState(false);

  // State Graph Diff
  const [stateDiff, setStateDiff] = useState<EpisodeStateDiffResponse | null>(null);

  // Hook Doctor
  const [hookDiag, setHookDiag] = useState<HookDiagnosis | null>(null);
  const [diagnosingHook, setDiagnosingHook] = useState(false);
  const [applyingVariantId, setApplyingVariantId] = useState<string | null>(null);

  // Compliance & Anti-Slop Audit
  const [complianceResult, setComplianceResult] = useState<ComplianceAuditResult | null>(null);
  const [auditingCompliance, setAuditingCompliance] = useState(false);

  // Inline creation modals/forms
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
    if (channels.length === 0) return;
    const ch = channels.find((c) => c.id === selectedChannelId) ?? channels[0]!;
    if (ch.id !== selectedChannelId) setSelectedChannelId(ch.id);

    const ser = ch.series.find((s) => s.id === selectedSeriesId) ?? ch.series[0];
    if (ser && ser.id !== selectedSeriesId) setSelectedSeriesId(ser.id);

    const ep = ser?.episodes.find((e) => e.id === selectedEpisodeId) ?? ser?.episodes[0];
    if (ep && ep.id !== selectedEpisodeId) setSelectedEpisodeId(ep.id);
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
    if (!activeEpisode) return;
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
    <div className="mx-auto max-w-[1440px] space-y-6 p-6 font-sans text-[#1C1917]">
      {/* Post-Mortem Tuning Banner (reads series.next_episode_tuning_json) */}
      {tuning && (
        <div className="rounded-[8px] border border-[#0284C7]/30 bg-white p-4 shadow-[0_2px_8px_rgba(146,64,14,0.08)]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[#0284C7]/25 bg-[#0284C7]/10 text-[#0369A1]">
                <TrendingUp className="h-4 w-4" />
              </div>
              <div className="space-y-1 text-xs">
                <div className="font-display text-sm font-normal text-[#1C1917]">
                  Vòng lặp Post-Mortem Tuning đang hoạt động cho Series &ldquo;{activeSeries?.title}&rdquo;
                </div>
                <div className="text-[#57534E]">
                  <strong className="text-[#1C1917]">Điều chỉnh Hook:</strong> {tuning.hookPacingAdjustment} ·{' '}
                  <strong className="text-[#1C1917]">Tiêu đề:</strong> {tuning.titleDirective} ·{' '}
                  <strong className="text-[#1C1917]">Thumbnail:</strong> {tuning.thumbnailDirective}
                </div>
                {tuning.actionItems.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {tuning.actionItems.map((item, i) => (
                      <span
                        key={i}
                        className="rounded-[4px] border border-[#0284C7]/25 bg-[#0284C7]/10 px-2 py-0.5 text-[11px] font-medium text-[#0369A1]"
                      >
                        {item}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <span className="shrink-0 rounded-[4px] border border-[#0284C7]/25 bg-[#0284C7]/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#0369A1] tabular-nums">
              Hook ≤ {tuning.targetHookWordsMax} từ/3s
            </span>
          </div>
        </div>
      )}

      {/* Main 3-Column Matrix: Left Hierarchy Tree | Right Episode Workbench */}
      <div className="grid gap-6 xl:grid-cols-12">
        {/* Left: Channel -> Series -> Episodes Tree */}
        <div className="space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)] xl:col-span-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E5E4] pb-3.5">
            <h2 className="flex items-center gap-2 font-display text-base font-normal text-[#1C1917]">
              <Tv className="h-4 w-4 text-[#92400E]" />
              <span>Kênh → Series → Tập</span>
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCreateMode(createMode === 'channel' ? 'none' : 'channel')}
                className="rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1C1917] transition-colors hover:border-[#92400E] hover:text-[#92400E]"
              >
                + Kênh
              </button>
              <button
                type="button"
                disabled={!activeChannel}
                onClick={() => setCreateMode(createMode === 'series' ? 'none' : 'series')}
                className="rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1C1917] transition-colors hover:border-[#92400E] hover:text-[#92400E] disabled:cursor-not-allowed disabled:opacity-50"
              >
                + Series
              </button>
              <button
                type="button"
                disabled={!activeSeries}
                onClick={() => setCreateMode(createMode === 'episode' ? 'none' : 'episode')}
                className="rounded-[8px] bg-[#92400E] px-2.5 py-1 text-[11px] font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#78350F] disabled:cursor-not-allowed disabled:opacity-50"
              >
                + Tập mới
              </button>
            </div>
          </div>

          {/* Inline Create Forms */}
          {createMode === 'channel' && (
            <form
              onSubmit={handleCreateChannel}
              className="space-y-2.5 rounded-[8px] border border-[#92400E]/30 bg-white p-3.5 text-xs shadow-[0_2px_8px_rgba(146,64,14,0.08)]"
            >
              <div className="font-display text-sm font-normal text-[#1C1917]">Tạo kênh truyền thông mới</div>
              <input
                type="text"
                required
                value={newChName}
                onChange={(e) => setNewChName(e.target.value)}
                placeholder="Tên kênh (VD: Khám Phá Vũ Trụ 360)"
                className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#78716C] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
              />
              <input
                type="text"
                required
                value={newChNiche}
                onChange={(e) => setNewChNiche(e.target.value)}
                placeholder="Ngách nội dung"
                className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#78716C] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
              />
              <div className="grid grid-cols-3 gap-1.5">
                <select
                  value={newChCase}
                  onChange={(e) => setNewChCase(e.target.value as CaseId)}
                  className="rounded-[8px] border border-[#E7E5E4] bg-white px-2 py-1.5 font-mono text-[11px] text-[#1C1917] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                >
                  {(['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] as CaseId[]).map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select
                  value={newChAspect}
                  onChange={(e) => setNewChAspect(e.target.value as AspectRatio)}
                  className="rounded-[8px] border border-[#E7E5E4] bg-white px-2 py-1.5 font-mono text-[11px] text-[#1C1917] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                >
                  <option value="9:16">9:16</option>
                  <option value="16:9">16:9</option>
                </select>
                <select
                  value={newChPlatform}
                  onChange={(e) => setNewChPlatform(e.target.value as PlatformType)}
                  className="rounded-[8px] border border-[#E7E5E4] bg-white px-2 py-1.5 font-mono text-[11px] text-[#1C1917] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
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
                  className="rounded-[8px] px-2.5 py-1.5 text-xs font-medium text-[#78716C] hover:bg-[#F5F5F4] hover:text-[#1C1917]"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="rounded-[8px] bg-[#92400E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#78350F]"
                >
                  Tạo kênh
                </button>
              </div>
            </form>
          )}

          {createMode === 'series' && activeChannel && (
            <form
              onSubmit={handleCreateSeries}
              className="space-y-2.5 rounded-[8px] border border-[#92400E]/30 bg-white p-3.5 text-xs shadow-[0_2px_8px_rgba(146,64,14,0.08)]"
            >
              <div className="font-display text-sm font-normal text-[#1C1917]">
                Tạo Series mới trong {activeChannel.name}
              </div>
              <input
                type="text"
                required
                value={newSerTitle}
                onChange={(e) => setNewSerTitle(e.target.value)}
                placeholder="Tên Series / Mùa mới"
                className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#78716C] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
              />
              <textarea
                rows={2}
                value={newSerPremise}
                onChange={(e) => setNewSerPremise(e.target.value)}
                placeholder="Tóm tắt tiền đề cốt truyện..."
                className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#78716C] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
              />
              <select
                value={newSerAudio}
                onChange={(e) => setNewSerAudio(e.target.value as AudioMode)}
                className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-2 font-mono text-[11px] text-[#1C1917] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
              >
                <option value="voiceover_first">voiceover_first (TTS tiếng Việt)</option>
                <option value="native_dialogue_hero">native_dialogue_hero (≤6s)</option>
                <option value="lyria_bpm_grid">lyria_bpm_grid</option>
              </select>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCreateMode('none')}
                  className="rounded-[8px] px-2.5 py-1.5 text-xs font-medium text-[#78716C] hover:bg-[#F5F5F4] hover:text-[#1C1917]"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="rounded-[8px] bg-[#92400E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#78350F]"
                >
                  Tạo Series
                </button>
              </div>
            </form>
          )}

          {createMode === 'episode' && activeSeries && (
            <form
              onSubmit={handleCreateEpisode}
              className="space-y-2.5 rounded-[8px] border border-[#16A34A]/35 bg-white p-3.5 text-xs shadow-[0_2px_8px_rgba(146,64,14,0.08)]"
            >
              <div className="font-display text-sm font-normal text-[#15803D]">
                Tạo Tập mới (tự động kế thừa State[N-1] từ tập trước)
              </div>
              <input
                type="text"
                required
                value={newEpTitle}
                onChange={(e) => setNewEpTitle(e.target.value)}
                placeholder="Tiêu đề Tập (VD: Tập 3: Hầm Ngầm Đáy Sông)"
                className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#78716C] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
              />
              <input
                type="text"
                value={newEpHook}
                onChange={(e) => setNewEpHook(e.target.value)}
                placeholder="Hook 3 giây đầu (≤12 từ)..."
                className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#78716C] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
              />
              <textarea
                rows={2}
                value={newEpScript}
                onChange={(e) => setNewEpScript(e.target.value)}
                placeholder="Kịch bản sơ bộ..."
                className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#78716C] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
              />
              <input
                type="text"
                value={newEpThumb}
                onChange={(e) => setNewEpThumb(e.target.value)}
                placeholder="Chữ trên Thumbnail (≤4 từ)"
                className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#78716C] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
              />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCreateMode('none')}
                  className="rounded-[8px] px-2.5 py-1.5 text-xs font-medium text-[#78716C] hover:bg-[#F5F5F4] hover:text-[#1C1917]"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-[8px] bg-[#92400E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#78350F]"
                >
                  <Plus className="h-3.5 w-3.5" /> Tạo &amp; Nối State
                </button>
              </div>
            </form>
          )}

          {/* Channel / Series / Episode Matrix */}
          <div className="space-y-3">
            {channels.map((ch) => {
              const chActive = ch.id === activeChannel?.id;
              return (
                <div
                  key={ch.id}
                  className={`rounded-[8px] border p-3.5 transition-all ${
                    chActive
                      ? 'border-[#92400E]/55 bg-white shadow-[0_4px_16px_rgba(146,64,14,0.10)]'
                      : 'border-[#E7E5E4] bg-white/70 hover:border-[#92400E]/35 hover:bg-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedChannelId(ch.id);
                      if (ch.series[0]) {
                        setSelectedSeriesId(ch.series[0].id);
                        if (ch.series[0].episodes[0]) {
                          setSelectedEpisodeId(ch.series[0].episodes[0].id);
                        }
                      }
                    }}
                    className="flex w-full items-start justify-between gap-2 text-left"
                  >
                    <div>
                      <div className="font-display text-sm font-normal text-[#1C1917]">{ch.name}</div>
                      <div className="mt-0.5 text-[11px] text-[#78716C]">{ch.niche}</div>
                    </div>
                    <span className="shrink-0 rounded-[4px] border border-[#92400E]/20 bg-[#FEF3C7] px-2 py-0.5 font-mono text-[10px] font-bold text-[#92400E]">
                      {ch.defaultCaseId} · {ch.defaultAspectRatio}
                    </span>
                  </button>

                  {ch.series.map((ser) => (
                    <div key={ser.id} className="mt-3 space-y-1.5 border-t border-[#F5F5F4] pt-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedChannelId(ch.id);
                          setSelectedSeriesId(ser.id);
                          if (ser.episodes[0]) setSelectedEpisodeId(ser.episodes[0].id);
                        }}
                        className="flex w-full items-center justify-between text-left text-xs font-semibold text-[#92400E] hover:text-[#78350F]"
                      >
                        <span className="flex items-center gap-1.5">
                          <Layers className="h-3.5 w-3.5" />
                          {ser.title}
                        </span>
                        <span className="font-mono text-[10px] font-medium text-[#78716C] tabular-nums">
                          {ser.episodes.length} tập
                        </span>
                      </button>

                      <div className="divide-y divide-[#F5F5F4] pl-1">
                        {ser.episodes.map((ep) => {
                          const epActive = ep.id === activeEpisode?.id;
                          return (
                            <button
                              key={ep.id}
                              type="button"
                              onClick={() => {
                                setSelectedChannelId(ch.id);
                                setSelectedSeriesId(ser.id);
                                setSelectedEpisodeId(ep.id);
                              }}
                              className={`flex w-full items-center justify-between gap-2 rounded-[8px] border px-2.5 py-2 text-left text-xs transition-colors ${
                                epActive
                                  ? 'border-[#92400E]/45 bg-[#92400E]/[0.06] font-semibold text-[#1C1917]'
                                  : 'border-transparent bg-transparent text-[#57534E] hover:bg-[#FEF3C7]/45 hover:text-[#1C1917]'
                              }`}
                            >
                              <span className="truncate">
                                <span className="mr-1.5 font-mono text-[10px] font-bold text-[#92400E] tabular-nums">
                                  E{String(ep.episodeNumber).padStart(2, '0')}
                                </span>
                                {ep.title}
                              </span>
                              <span
                                className={`shrink-0 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                  ep.stateOut
                                    ? 'border-[#84CC16]/35 bg-[#84CC16]/18 text-[#3F6212]'
                                    : 'border-[#E7E5E4] bg-[#F5F5F4] text-[#57534E]'
                                }`}
                              >
                                {ep.stateOut ? 'State✓' : ep.status}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Episode Editor, State Graph Diff, Hook Doctor & Anti-Slop */}
        <div className="space-y-5 xl:col-span-8">
          {!activeEpisode ? (
            <div className="rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-8 text-center text-xs text-[#78716C] shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
              Chọn 1 tập ở cột bên trái để xem Sổ cái State Graph và chạy 3-Second Hook Doctor.
            </div>
          ) : (
            <>
              {/* Episode Script & Hook Workbench */}
              <section className="space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E5E4] pb-3.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-[4px] border border-[#92400E]/25 bg-[#FEF3C7] px-2 py-0.5 font-mono text-xs font-bold text-[#92400E] tabular-nums">
                        Tập {activeEpisode.episodeNumber}
                      </span>
                      <h2 className="font-display text-base font-normal text-[#1C1917]">{activeEpisode.title}</h2>
                    </div>
                    <p className="mt-1 text-xs text-[#78716C]">
                      {activeChannel?.name} · {activeSeries?.title} · Audio:{' '}
                      <span className="font-mono text-[11px] text-[#57534E]">{activeSeries?.audioMode}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={auditingCompliance}
                      onClick={() => void handleComplianceAudit()}
                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[#92400E] bg-transparent px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#92400E]/[0.06] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>{auditingCompliance ? 'Đang kiểm...' : 'Kiểm Anti-Slop & FTC'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingEpisode}
                      onClick={() => void handleSaveEpisode()}
                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[#92400E] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#78350F] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{savingEpisode ? 'Đang lưu...' : 'Lưu tập'}</span>
                    </button>
                  </div>
                </div>

                <div className="grid gap-3 md:grid-cols-3">
                  <div className="md:col-span-2">
                    <label className="mb-1.5 block text-xs font-semibold text-[#1C1917]">
                      Hook 3 giây đầu (Mục tiêu ≤12 từ @140wpm, hành động 0.0s, open-loop)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={editHook}
                        onChange={(e) => setEditHook(e.target.value)}
                        className="flex-1 rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#78716C] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={diagnosingHook}
                        onClick={() => void handleDiagnoseHook()}
                        className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[#92400E] px-3.5 py-2 text-xs font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#78350F] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>{diagnosingHook ? 'Đang chấm...' : 'Hook Doctor'}</span>
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-[#1C1917]">
                      Chữ Thumbnail Mobile (≤4 từ)
                    </label>
                    <input
                      type="text"
                      value={editThumb}
                      onChange={(e) => setEditThumb(e.target.value)}
                      className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 font-mono text-xs font-semibold text-[#92400E] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1C1917]">
                    Kịch bản / Lời bình Tập {activeEpisode.episodeNumber}
                  </label>
                  <textarea
                    rows={4}
                    value={editScript}
                    onChange={(e) => setEditScript(e.target.value)}
                    className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3.5 py-2.5 text-xs leading-relaxed text-[#1C1917] placeholder:text-[#78716C] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                  />
                </div>

                {/* Anti-Slop N-gram & FTC/YMYL Audit Report */}
                {complianceResult && (
                  <div
                    className={`rounded-[8px] border p-4 text-xs ${
                      complianceResult.passed
                        ? 'border-[#16A34A]/30 bg-[#16A34A]/10'
                        : 'border-[#DC2626]/30 bg-[#DC2626]/10'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-semibold text-[#1C1917]">
                        {complianceResult.passed ? (
                          <ShieldCheck className="h-4 w-4 text-[#15803D]" />
                        ) : (
                          <ShieldAlert className="h-4 w-4 text-[#DC2626]" />
                        )}
                        Kết quả Anti-Slop N-gram &amp; Compliance 2026
                      </span>
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-semibold tabular-nums">
                        <span className="rounded-[4px] border border-[#16A34A]/25 bg-white px-2 py-0.5 text-[#15803D]">
                          Originality: {complianceResult.antiSlop.originalityScore.toFixed(1)}%
                        </span>
                        <span className="rounded-[4px] border border-[#D97706]/25 bg-white px-2 py-0.5 text-[#B45309]">
                          Jaccard 3-gram: {complianceResult.antiSlop.maxJaccardOverlapPct}%
                        </span>
                        <span className="rounded-[4px] border border-[#0284C7]/25 bg-white px-2 py-0.5 text-[#0369A1]">
                          Thumb: {complianceResult.flags.thumbnailWordCount} từ
                        </span>
                      </div>
                    </div>
                    {complianceResult.issues.length > 0 && (
                      <div className="mt-2.5 space-y-1.5">
                        {complianceResult.issues.map((iss, idx) => (
                          <div
                            key={idx}
                            className="rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-[11px]"
                          >
                            <span className="font-mono font-bold text-[#B45309]">[{iss.code}]</span>{' '}
                            <span className="text-[#1C1917]">{iss.message}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* 3-Second Hook & Retention Doctor Panel */}
              {hookDiag && (
                <section className="space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E5E4] pb-3.5">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] border border-[#92400E]/25 bg-[#FEF3C7] font-mono text-sm font-bold text-[#92400E] tabular-nums">
                        {hookDiag.score}
                      </div>
                      <div>
                        <h3 className="font-display text-base font-normal text-[#1C1917]">
                          3-Second Hook &amp; Retention Doctor
                        </h3>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#78716C] tabular-nums">
                          <span>{hookDiag.wordCountFirst3s} từ / 3s</span>
                          <span>· ~{hookDiag.estimatedSecondsAt140Wpm.toFixed(1)}s @140wpm</span>
                          <span
                            className={
                              hookDiag.hasActionAtZeroSec
                                ? 'font-semibold text-[#15803D]'
                                : 'font-semibold text-[#B45309]'
                            }
                          >
                            {hookDiag.hasActionAtZeroSec ? '✓ Hành động 0.0s' : '✗ Thiếu hành động 0.0s'}
                          </span>
                          <span
                            className={
                              hookDiag.hasOpenLoop
                                ? 'font-semibold text-[#15803D]'
                                : 'font-semibold text-[#B45309]'
                            }
                          >
                            {hookDiag.hasOpenLoop ? '✓ Có Open-Loop' : '✗ Thiếu Open-Loop'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {hookDiag.issues.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {hookDiag.issues.map((issue, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center gap-1 rounded-[4px] border border-[#D97706]/25 bg-[#D97706]/12 px-2.5 py-1 text-[11px] font-semibold text-[#B45309]"
                        >
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          {issue}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* 4 A/B Hook Variants with 1-Click Apply */}
                  <div className="grid gap-3 md:grid-cols-2">
                    {hookDiag.variants.map((variant) => (
                      <div
                        key={variant.id}
                        className="flex flex-col rounded-[8px] border border-[#E7E5E4] bg-white p-4 shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-shadow hover:shadow-[0_4px_16px_rgba(146,64,14,0.10)]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="rounded-[4px] border border-[#92400E]/20 bg-[#FEF3C7] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#92400E]">
                            {variant.angle}
                          </span>
                          <span className="font-mono text-[11px] font-bold text-[#15803D] tabular-nums">
                            ~{variant.expectedScore}/100 · {variant.estimatedWords} từ
                          </span>
                        </div>
                        <p className="mt-2 text-xs font-semibold leading-relaxed text-[#1C1917]">
                          &ldquo;{variant.text}&rdquo;
                        </p>
                        <p className="mt-1 text-[11px] text-[#78716C]">
                          Hình 0.0s: {variant.visualCue}
                        </p>
                        <button
                          type="button"
                          disabled={applyingVariantId === variant.id}
                          onClick={() => void handleApplyHookVariant(variant.id, variant.text)}
                          className="mt-auto inline-flex items-center justify-center gap-1.5 self-end rounded-[8px] border border-[#92400E] bg-transparent px-3 py-1.5 text-[11px] font-semibold text-[#92400E] transition-colors hover:bg-[#92400E]/[0.06] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Zap className="h-3 w-3" />
                          <span>{applyingVariantId === variant.id ? 'Đang áp dụng...' : 'Apply Hook này'}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Episode State Graph Diff (state_in vs state_out) + Hook & Cliffhanger Ledger */}
              <section className="space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E5E4] pb-3.5">
                  <div className="flex items-center gap-2">
                    <GitCompare className="h-4 w-4 text-[#92400E]" />
                    <h3 className="font-display text-base font-normal text-[#1C1917]">
                      Episode State Graph Diff (State[N-1] → State[N]) &amp; Cliffhanger Ledger
                    </h3>
                  </div>
                  <span
                    className={`rounded-[4px] border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                      activeEpisode.stateOut
                        ? 'border-[#16A34A]/25 bg-[#16A34A]/12 text-[#15803D]'
                        : 'border-[#E7E5E4] bg-[#F5F5F4] text-[#57534E]'
                    }`}
                  >
                    {activeEpisode.stateOut ? 'Đã commit State[N]' : 'Chưa commit (chờ Gate 3)'}
                  </span>
                </div>

                {/* Side-by-side State In vs State Out */}
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-4 text-xs shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
                    <div className="font-mono text-[11px] font-bold text-[#0369A1]">
                      STATE_IN (Kế thừa từ Tập {activeEpisode.stateIn.episodeNumber})
                    </div>
                    <p className="mt-1.5 leading-relaxed text-[#57534E]">
                      {activeEpisode.stateIn.worldStateSummary}
                    </p>
                    {activeEpisode.stateIn.characters.length > 0 && (
                      <div className="mt-2.5 space-y-2">
                        {activeEpisode.stateIn.characters.map((ch, i) => (
                          <div
                            key={i}
                            className="rounded-[8px] border border-[#E7E5E4] bg-[#FEF3C7]/40 p-2.5 text-[11px]"
                          >
                            <div className="font-semibold text-[#1C1917]">{ch.name} · {ch.location}</div>
                            <div className="text-[#57534E]">Trang phục: {ch.wardrobe}</div>
                            <div className="text-[#57534E]">Tình trạng: {ch.physicalCondition}</div>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="mt-3 rounded-[8px] border border-[#D97706]/25 bg-[#D97706]/10 p-2.5 text-[11px] text-[#92400E]">
                      <strong>Cliffhanger đầu vào:</strong> {activeEpisode.stateIn.cliffhangerHook || '—'}
                    </div>
                  </div>

                  <div className="rounded-[8px] border border-[#16A34A]/30 bg-white p-4 text-xs shadow-[0_2px_8px_rgba(146,64,14,0.08)]">
                    <div className="font-mono text-[11px] font-bold text-[#15803D]">
                      STATE_OUT (Đầu ra Tập {activeEpisode.episodeNumber})
                    </div>
                    {activeEpisode.stateOut ? (
                      <>
                        <p className="mt-1.5 leading-relaxed text-[#1C1917]">
                          {activeEpisode.stateOut.worldStateSummary}
                        </p>
                        {activeEpisode.stateOut.characters.length > 0 && (
                          <div className="mt-2.5 space-y-2">
                            {activeEpisode.stateOut.characters.map((ch, i) => (
                              <div
                                key={i}
                                className="rounded-[8px] border border-[#16A34A]/20 bg-[#16A34A]/[0.05] p-2.5 text-[11px]"
                              >
                                <div className="font-semibold text-[#1C1917]">{ch.name} · {ch.location}</div>
                                <div className="text-[#57534E]">Trang phục: {ch.wardrobe}</div>
                                <div className="text-[#57534E]">Tình trạng: {ch.physicalCondition}</div>
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="mt-3 rounded-[8px] border border-[#16A34A]/25 bg-[#16A34A]/10 p-2.5 text-[11px] text-[#15803D]">
                          <strong>Cliffhanger mở Tập {activeEpisode.episodeNumber + 1}:</strong>{' '}
                          {activeEpisode.stateOut.cliffhangerHook || '—'}
                        </div>
                      </>
                    ) : (
                      <div className="mt-4 rounded-[8px] border border-dashed border-[#D6D3D1] bg-[#FEF3C7]/35 p-4 text-center text-[11px] text-[#78716C]">
                        State[N] chỉ được commit vào Series sau khi hoàn tất chạy Workflow &amp; duyệt Gate 3 để không làm hỏng mạch truyện các tập sau.
                      </div>
                    )}
                  </div>
                </div>

                {/* Structured Diff Rows */}
                {stateDiff && stateDiff.diffs.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-[#1C1917]">
                      Bảng biến thiên cốt truyện (
                      <span className="font-mono tabular-nums">{stateDiff.diffs.length}</span> thay đổi)
                    </div>
                    <div className="divide-y divide-[#F5F5F4] overflow-hidden rounded-[8px] border border-[#E7E5E4] bg-white">
                      {stateDiff.diffs.map((d, i) => (
                        <div
                          key={i}
                          className="grid gap-2 px-3.5 py-2.5 text-[11px] transition-colors hover:bg-[#FEF3C7]/35 sm:grid-cols-12"
                        >
                          <span className="font-mono font-semibold text-[#92400E] sm:col-span-3">
                            {d.field}
                          </span>
                          <span className="text-[#78716C] sm:col-span-4">{d.before || '—'}</span>
                          <span className="flex items-center gap-1.5 font-medium text-[#15803D] sm:col-span-5">
                            <ArrowRight className="h-3 w-3 shrink-0 text-[#78716C]" />
                            <span>{d.after || '—'}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Series Hook & Cliffhanger Ledger across episodes */}
                {activeSeries && activeSeries.episodes.length > 0 && (
                  <div className="border-t border-[#E7E5E4] pt-3.5">
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#1C1917]">
                      <Activity className="h-3.5 w-3.5 text-[#D97706]" />
                      <span>Sổ cái Hook &amp; Cliffhanger xuyên suốt Series</span>
                    </div>
                    <div className="divide-y divide-[#F5F5F4] overflow-hidden rounded-[8px] border border-[#E7E5E4] bg-white">
                      {activeSeries.episodes.map((ep) => (
                        <div
                          key={ep.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-[11px] transition-colors hover:bg-[#FEF3C7]/35"
                        >
                          <div>
                            <span className="mr-2 font-mono font-bold text-[#92400E] tabular-nums">
                              E{String(ep.episodeNumber).padStart(2, '0')}
                            </span>
                            <span className="font-medium text-[#1C1917]">{ep.hookText || '(Chưa có Hook)'}</span>
                          </div>
                          <span className="flex items-center gap-1 text-[11px] font-medium text-[#B45309]">
                            {ep.stateOut?.cliffhangerHook ? (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" />
                                <span className="max-w-xs truncate">{ep.stateOut.cliffhangerHook}</span>
                              </>
                            ) : (
                              <span className="text-[#78716C]">Chờ chốt cliffhanger</span>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
