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
    <div className="mx-auto max-w-[1440px] space-y-5 p-5">
      {/* Post-Mortem Tuning Banner (reads series.next_episode_tuning_json) */}
      {tuning && (
        <div className="rounded-xl border border-cyan-500/40 bg-cyan-500/8 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <TrendingUp className="mt-0.5 h-5 w-5 shrink-0 text-cyan-300" />
              <div className="space-y-1 text-xs">
                <div className="font-semibold text-cyan-100">
                  Vòng lặp Post-Mortem Tuning đang hoạt động cho Series &ldquo;{activeSeries?.title}&rdquo;
                </div>
                <div className="text-slate-300">
                  <strong>Điều chỉnh Hook:</strong> {tuning.hookPacingAdjustment} ·{' '}
                  <strong>Tiêu đề:</strong> {tuning.titleDirective} ·{' '}
                  <strong>Thumbnail:</strong> {tuning.thumbnailDirective}
                </div>
                {tuning.actionItems.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {tuning.actionItems.map((item, i) => (
                      <span
                        key={i}
                        className="rounded border border-cyan-500/30 bg-[#0A131C] px-2 py-0.5 text-[11px] text-cyan-200"
                      >
                        {item}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <span className="rounded bg-cyan-500/20 px-2 py-0.5 font-mono text-[10px] text-cyan-200 tabular-nums">
              Hook ≤ {tuning.targetHookWordsMax} từ/3s
            </span>
          </div>
        </div>
      )}

      {/* Main 3-Column Matrix: Left Hierarchy Tree | Right Episode Workbench */}
      <div className="grid gap-5 xl:grid-cols-12">
        {/* Left: Channel -> Series -> Episodes Tree */}
        <div className="studio-panel space-y-4 rounded-xl p-4 xl:col-span-4">
          <div className="flex items-center justify-between border-b border-[#1E2636] pb-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Tv className="h-4 w-4 text-cyan-400" />
              <span>Kênh → Series → Tập</span>
            </h2>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCreateMode(createMode === 'channel' ? 'none' : 'channel')}
                className="rounded-md border border-[#253045] bg-[#131926] px-2 py-1 text-[11px] text-slate-200 hover:border-cyan-500/40"
              >
                + Kênh
              </button>
              <button
                type="button"
                disabled={!activeChannel}
                onClick={() => setCreateMode(createMode === 'series' ? 'none' : 'series')}
                className="rounded-md border border-[#253045] bg-[#131926] px-2 py-1 text-[11px] text-slate-200 hover:border-cyan-500/40 disabled:opacity-40"
              >
                + Series
              </button>
              <button
                type="button"
                disabled={!activeSeries}
                onClick={() => setCreateMode(createMode === 'episode' ? 'none' : 'episode')}
                className="rounded-md bg-cyan-500 px-2 py-1 text-[11px] font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-40"
              >
                + Tập mới
              </button>
            </div>
          </div>

          {/* Inline Create Forms */}
          {createMode === 'channel' && (
            <form onSubmit={handleCreateChannel} className="space-y-2 rounded-lg border border-cyan-500/35 bg-[#0C121D] p-3 text-xs">
              <div className="font-semibold text-cyan-200">Tạo kênh truyền thông mới</div>
              <input
                type="text"
                required
                value={newChName}
                onChange={(e) => setNewChName(e.target.value)}
                placeholder="Tên kênh (VD: Khám Phá Vũ Trụ 360)"
                className="w-full rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 text-xs text-slate-100"
              />
              <input
                type="text"
                required
                value={newChNiche}
                onChange={(e) => setNewChNiche(e.target.value)}
                placeholder="Ngách nội dung"
                className="w-full rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 text-xs text-slate-100"
              />
              <div className="grid grid-cols-3 gap-1.5">
                <select
                  value={newChCase}
                  onChange={(e) => setNewChCase(e.target.value as CaseId)}
                  className="rounded border border-[#253045] bg-[#090C12] px-1.5 py-1 font-mono text-[11px] text-slate-100"
                >
                  {(['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] as CaseId[]).map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select
                  value={newChAspect}
                  onChange={(e) => setNewChAspect(e.target.value as AspectRatio)}
                  className="rounded border border-[#253045] bg-[#090C12] px-1.5 py-1 font-mono text-[11px] text-slate-100"
                >
                  <option value="9:16">9:16</option>
                  <option value="16:9">16:9</option>
                </select>
                <select
                  value={newChPlatform}
                  onChange={(e) => setNewChPlatform(e.target.value as PlatformType)}
                  className="rounded border border-[#253045] bg-[#090C12] px-1.5 py-1 font-mono text-[11px] text-slate-100"
                >
                  <option value="youtube_shorts">YT Shorts</option>
                  <option value="youtube_long">YT Long</option>
                  <option value="tiktok">TikTok</option>
                </select>
              </div>
              <div className="flex justify-end gap-1.5">
                <button type="button" onClick={() => setCreateMode('none')} className="px-2 py-1 text-slate-400">Hủy</button>
                <button type="submit" className="rounded bg-cyan-500 px-3 py-1 font-semibold text-slate-950">Tạo kênh</button>
              </div>
            </form>
          )}

          {createMode === 'series' && activeChannel && (
            <form onSubmit={handleCreateSeries} className="space-y-2 rounded-lg border border-cyan-500/35 bg-[#0C121D] p-3 text-xs">
              <div className="font-semibold text-cyan-200">Tạo Series mới trong {activeChannel.name}</div>
              <input
                type="text"
                required
                value={newSerTitle}
                onChange={(e) => setNewSerTitle(e.target.value)}
                placeholder="Tên Series / Mùa mới"
                className="w-full rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 text-xs text-slate-100"
              />
              <textarea
                rows={2}
                value={newSerPremise}
                onChange={(e) => setNewSerPremise(e.target.value)}
                placeholder="Tóm tắt tiền đề cốt truyện..."
                className="w-full rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 text-xs text-slate-100"
              />
              <select
                value={newSerAudio}
                onChange={(e) => setNewSerAudio(e.target.value as AudioMode)}
                className="w-full rounded border border-[#253045] bg-[#090C12] px-2 py-1.5 font-mono text-[11px] text-slate-100"
              >
                <option value="voiceover_first">voiceover_first (TTS tiếng Việt)</option>
                <option value="native_dialogue_hero">native_dialogue_hero (≤6s)</option>
                <option value="lyria_bpm_grid">lyria_bpm_grid</option>
              </select>
              <div className="flex justify-end gap-1.5">
                <button type="button" onClick={() => setCreateMode('none')} className="px-2 py-1 text-slate-400">Hủy</button>
                <button type="submit" className="rounded bg-cyan-500 px-3 py-1 font-semibold text-slate-950">Tạo Series</button>
              </div>
            </form>
          )}

          {createMode === 'episode' && activeSeries && (
            <form onSubmit={handleCreateEpisode} className="space-y-2 rounded-lg border border-emerald-500/40 bg-[#0B1715] p-3 text-xs">
              <div className="font-semibold text-emerald-200">
                Tạo Tập mới (tự động kế thừa State[N-1] từ tập trước)
              </div>
              <input
                type="text"
                required
                value={newEpTitle}
                onChange={(e) => setNewEpTitle(e.target.value)}
                placeholder="Tiêu đề Tập (VD: Tập 3: Hầm Ngầm Đáy Sông)"
                className="w-full rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 text-xs text-slate-100"
              />
              <input
                type="text"
                value={newEpHook}
                onChange={(e) => setNewEpHook(e.target.value)}
                placeholder="Hook 3 giây đầu (≤12 từ)..."
                className="w-full rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 text-xs text-slate-100"
              />
              <textarea
                rows={2}
                value={newEpScript}
                onChange={(e) => setNewEpScript(e.target.value)}
                placeholder="Kịch bản sơ bộ..."
                className="w-full rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 text-xs text-slate-100"
              />
              <input
                type="text"
                value={newEpThumb}
                onChange={(e) => setNewEpThumb(e.target.value)}
                placeholder="Chữ trên Thumbnail (≤4 từ)"
                className="w-full rounded border border-[#253045] bg-[#090C12] px-2.5 py-1.5 text-xs text-slate-100"
              />
              <div className="flex justify-end gap-1.5">
                <button type="button" onClick={() => setCreateMode('none')} className="px-2 py-1 text-slate-400">Hủy</button>
                <button type="submit" className="inline-flex items-center gap-1 rounded bg-emerald-500 px-3 py-1 font-semibold text-slate-950">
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
                  className={`rounded-xl border p-3 transition-colors ${
                    chActive
                      ? 'border-cyan-500/45 bg-[#101624]'
                      : 'border-[#1E2636] bg-[#0C1018]'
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
                      <div className="text-xs font-semibold text-slate-100">{ch.name}</div>
                      <div className="mt-0.5 text-[11px] text-slate-400">{ch.niche}</div>
                    </div>
                    <span className="shrink-0 rounded bg-[#1B2435] px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-300">
                      {ch.defaultCaseId} · {ch.defaultAspectRatio}
                    </span>
                  </button>

                  {ch.series.map((ser) => (
                    <div key={ser.id} className="mt-2.5 space-y-1.5 border-t border-[#1C2536] pt-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedChannelId(ch.id);
                          setSelectedSeriesId(ser.id);
                          if (ser.episodes[0]) setSelectedEpisodeId(ser.episodes[0].id);
                        }}
                        className="flex w-full items-center justify-between text-left text-[11px] font-medium text-violet-300"
                      >
                        <span className="flex items-center gap-1.5">
                          <Layers className="h-3 w-3" />
                          {ser.title}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {ser.episodes.length} tập
                        </span>
                      </button>

                      <div className="space-y-1 pl-2">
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
                              className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                                epActive
                                  ? 'border-cyan-500/55 bg-cyan-500/12 text-cyan-100'
                                  : 'border-transparent bg-[#111723] text-slate-300 hover:border-[#263248]'
                              }`}
                            >
                              <span className="truncate">
                                <span className="mr-1.5 font-mono text-[10px] text-cyan-400">
                                  E{String(ep.episodeNumber).padStart(2, '0')}
                                </span>
                                {ep.title}
                              </span>
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] ${
                                  ep.stateOut
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : 'bg-slate-800 text-slate-400'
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
            <div className="studio-panel rounded-xl p-8 text-center text-xs text-slate-400">
              Chọn 1 tập ở cột bên trái để xem Sổ cái State Graph và chạy 3-Second Hook Doctor.
            </div>
          ) : (
            <>
              {/* Episode Script & Hook Workbench */}
              <section className="studio-panel space-y-4 rounded-xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2636] pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-violet-500/20 px-2 py-0.5 font-mono text-xs font-bold text-violet-200">
                        Tập {activeEpisode.episodeNumber}
                      </span>
                      <h2 className="text-sm font-semibold text-slate-100">{activeEpisode.title}</h2>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {activeChannel?.name} · {activeSeries?.title} · Audio: {activeSeries?.audioMode}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={auditingCompliance}
                      onClick={() => void handleComplianceAudit()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/12 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>{auditingCompliance ? 'Đang kiểm...' : 'Kiểm Anti-Slop & FTC'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingEpisode}
                      onClick={() => void handleSaveEpisode()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{savingEpisode ? 'Đang lưu...' : 'Lưu tập'}</span>
                    </button>
                  </div>
                </div>

                <div className="grid gap-3 md:grid-cols-3">
                  <div className="md:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-slate-300">
                      Hook 3 giây đầu (Mục tiêu ≤12 từ @140wpm, hành động 0.0s, open-loop)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={editHook}
                        onChange={(e) => setEditHook(e.target.value)}
                        className="flex-1 rounded-lg border border-[#253045] bg-[#090C12] px-3 py-2 text-xs text-slate-100"
                      />
                      <button
                        type="button"
                        disabled={diagnosingHook}
                        onClick={() => void handleDiagnoseHook()}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-violet-500 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-400 disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>{diagnosingHook ? 'Đang chấm...' : 'Hook Doctor'}</span>
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">
                      Chữ Thumbnail Mobile (≤4 từ)
                    </label>
                    <input
                      type="text"
                      value={editThumb}
                      onChange={(e) => setEditThumb(e.target.value)}
                      className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-3 py-2 font-mono text-xs text-amber-200"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Kịch bản / Lời bình Tập {activeEpisode.episodeNumber}
                  </label>
                  <textarea
                    rows={4}
                    value={editScript}
                    onChange={(e) => setEditScript(e.target.value)}
                    className="w-full rounded-lg border border-[#253045] bg-[#090C12] px-3 py-2 text-xs leading-relaxed text-slate-200"
                  />
                </div>

                {/* Anti-Slop N-gram & FTC/YMYL Audit Report */}
                {complianceResult && (
                  <div
                    className={`rounded-xl border p-3.5 text-xs ${
                      complianceResult.passed
                        ? 'border-emerald-500/40 bg-emerald-500/8'
                        : 'border-rose-500/45 bg-rose-500/10'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-semibold text-slate-100">
                        {complianceResult.passed ? (
                          <ShieldCheck className="h-4 w-4 text-emerald-400" />
                        ) : (
                          <ShieldAlert className="h-4 w-4 text-rose-400" />
                        )}
                        Kết quả Anti-Slop N-gram &amp; Compliance 2026
                      </span>
                      <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                        <span className="text-emerald-300">
                          Originality: {complianceResult.antiSlop.originalityScore.toFixed(1)}%
                        </span>
                        <span className="text-amber-300">
                          Jaccard 3-gram: {complianceResult.antiSlop.maxJaccardOverlapPct}%
                        </span>
                        <span className="text-cyan-300">
                          Thumb: {complianceResult.flags.thumbnailWordCount} từ
                        </span>
                      </div>
                    </div>
                    {complianceResult.issues.length > 0 && (
                      <div className="mt-2 space-y-1.5">
                        {complianceResult.issues.map((iss, idx) => (
                          <div
                            key={idx}
                            className="rounded-lg border border-white/10 bg-[#0A0D14] px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="font-mono font-bold text-amber-300">[{iss.code}]</span>{' '}
                            <span className="text-slate-200">{iss.message}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* 3-Second Hook & Retention Doctor Panel */}
              {hookDiag && (
                <section className="studio-panel space-y-3.5 rounded-xl p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2636] pb-3">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-violet-500/40 bg-violet-500/15 font-mono text-sm font-bold text-violet-200 tabular-nums">
                        {hookDiag.score}
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-slate-100">
                          3-Second Hook &amp; Retention Doctor
                        </h3>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
                          <span>{hookDiag.wordCountFirst3s} từ / 3s</span>
                          <span>· ~{hookDiag.estimatedSecondsAt140Wpm.toFixed(1)}s @140wpm</span>
                          <span className={hookDiag.hasActionAtZeroSec ? 'text-emerald-400' : 'text-amber-300'}>
                            {hookDiag.hasActionAtZeroSec ? '✓ Hành động 0.0s' : '✗ Thiếu hành động 0.0s'}
                          </span>
                          <span className={hookDiag.hasOpenLoop ? 'text-emerald-400' : 'text-amber-300'}>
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
                          className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200"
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
                        className="flex flex-col rounded-xl border border-[#242E42] bg-[#101520] p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="rounded bg-violet-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-violet-200">
                            {variant.angle}
                          </span>
                          <span className="font-mono text-[11px] font-bold text-emerald-300 tabular-nums">
                            ~{variant.expectedScore}/100 · {variant.estimatedWords} từ
                          </span>
                        </div>
                        <p className="mt-2 text-xs font-medium leading-relaxed text-slate-100">
                          &ldquo;{variant.text}&rdquo;
                        </p>
                        <p className="mt-1 text-[11px] text-slate-400">
                          Hình 0.0s: {variant.visualCue}
                        </p>
                        <button
                          type="button"
                          disabled={applyingVariantId === variant.id}
                          onClick={() => void handleApplyHookVariant(variant.id, variant.text)}
                          className="mt-auto inline-flex items-center justify-center gap-1.5 self-end rounded-lg border border-cyan-500/45 bg-cyan-500/12 px-3 py-1.5 pt-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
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
              <section className="studio-panel space-y-4 rounded-xl p-5">
                <div className="flex items-center justify-between border-b border-[#1E2636] pb-3">
                  <div className="flex items-center gap-2">
                    <GitCompare className="h-4 w-4 text-cyan-400" />
                    <h3 className="text-sm font-semibold text-slate-100">
                      Episode State Graph Diff (State[N-1] → State[N]) &amp; Cliffhanger Ledger
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400">
                    {activeEpisode.stateOut ? 'Đã commit State[N]' : 'Chưa commit (chờ Gate 3)'}
                  </span>
                </div>

                {/* Side-by-side State In vs State Out */}
                <div className="grid gap-3.5 md:grid-cols-2">
                  <div className="rounded-xl border border-[#232D42] bg-[#0B0F17] p-3.5 text-xs">
                    <div className="font-mono text-[11px] font-semibold text-cyan-300">
                      STATE_IN (Kế thừa từ Tập {activeEpisode.stateIn.episodeNumber})
                    </div>
                    <p className="mt-1.5 leading-relaxed text-slate-300">
                      {activeEpisode.stateIn.worldStateSummary}
                    </p>
                    {activeEpisode.stateIn.characters.length > 0 && (
                      <div className="mt-2.5 space-y-1.5">
                        {activeEpisode.stateIn.characters.map((ch, i) => (
                          <div key={i} className="rounded border border-[#1D2638] bg-[#101520] p-2 text-[11px]">
                            <div className="font-semibold text-slate-100">{ch.name} · {ch.location}</div>
                            <div className="text-slate-400">Trang phục: {ch.wardrobe}</div>
                            <div className="text-slate-400">Tình trạng: {ch.physicalCondition}</div>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="mt-2.5 rounded border border-amber-500/25 bg-amber-500/8 p-2 text-[11px] text-amber-200">
                      <strong>Cliffhanger đầu vào:</strong> {activeEpisode.stateIn.cliffhangerHook || '—'}
                    </div>
                  </div>

                  <div className="rounded-xl border border-emerald-500/30 bg-[#0B1415] p-3.5 text-xs">
                    <div className="font-mono text-[11px] font-semibold text-emerald-300">
                      STATE_OUT (Đầu ra Tập {activeEpisode.episodeNumber})
                    </div>
                    {activeEpisode.stateOut ? (
                      <>
                        <p className="mt-1.5 leading-relaxed text-slate-200">
                          {activeEpisode.stateOut.worldStateSummary}
                        </p>
                        {activeEpisode.stateOut.characters.length > 0 && (
                          <div className="mt-2.5 space-y-1.5">
                            {activeEpisode.stateOut.characters.map((ch, i) => (
                              <div key={i} className="rounded border border-emerald-500/20 bg-[#0E1A1B] p-2 text-[11px]">
                                <div className="font-semibold text-emerald-100">{ch.name} · {ch.location}</div>
                                <div className="text-slate-300">Trang phục: {ch.wardrobe}</div>
                                <div className="text-slate-300">Tình trạng: {ch.physicalCondition}</div>
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="mt-2.5 rounded border border-emerald-500/30 bg-emerald-500/10 p-2 text-[11px] text-emerald-200">
                          <strong>Cliffhanger mở Tập {activeEpisode.episodeNumber + 1}:</strong>{' '}
                          {activeEpisode.stateOut.cliffhangerHook || '—'}
                        </div>
                      </>
                    ) : (
                      <div className="mt-4 rounded-lg border border-dashed border-[#243247] p-4 text-center text-[11px] text-slate-400">
                        State[N] chỉ được commit vào Series sau khi hoàn tất chạy Workflow &amp; duyệt Gate 3 để không làm hỏng mạch truyện các tập sau.
                      </div>
                    )}
                  </div>
                </div>

                {/* Structured Diff Rows */}
                {stateDiff && stateDiff.diffs.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-300">
                      Bảng biến thiên cốt truyện ({stateDiff.diffs.length} thay đổi)
                    </div>
                    <div className="divide-y divide-[#1A2130] overflow-hidden rounded-lg border border-[#1E2636]">
                      {stateDiff.diffs.map((d, i) => (
                        <div key={i} className="grid gap-2 bg-[#0D1119] px-3 py-2 text-[11px] sm:grid-cols-12">
                          <span className="font-mono font-semibold text-cyan-300 sm:col-span-3">
                            {d.field}
                          </span>
                          <span className="text-slate-400 sm:col-span-4">{d.before || '—'}</span>
                          <span className="flex items-center gap-1.5 text-emerald-300 sm:col-span-5">
                            <ArrowRight className="h-3 w-3 shrink-0 text-slate-500" />
                            <span>{d.after || '—'}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Series Hook & Cliffhanger Ledger across episodes */}
                {activeSeries && activeSeries.episodes.length > 0 && (
                  <div className="border-t border-[#1E2636] pt-3">
                    <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                      <Activity className="h-3.5 w-3.5 text-amber-400" />
                      <span>Sổ cái Hook &amp; Cliffhanger xuyên suốt Series</span>
                    </div>
                    <div className="space-y-1.5">
                      {activeSeries.episodes.map((ep) => (
                        <div
                          key={ep.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1E2636] bg-[#0B0F17] px-3 py-2 text-[11px]"
                        >
                          <div>
                            <span className="mr-2 font-mono font-bold text-cyan-300">
                              E{String(ep.episodeNumber).padStart(2, '0')}
                            </span>
                            <span className="font-medium text-slate-200">{ep.hookText || '(Chưa có Hook)'}</span>
                          </div>
                          <span className="flex items-center gap-1 text-[10px] text-amber-300">
                            {ep.stateOut?.cliffhangerHook ? (
                              <>
                                <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                                <span className="max-w-xs truncate">{ep.stateOut.cliffhangerHook}</span>
                              </>
                            ) : (
                              <span className="text-slate-500">Chờ chốt cliffhanger</span>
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
