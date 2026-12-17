import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  Lock,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import type {
  ComplianceAuditResult,
  PlatformType,
  PostMortemResponse,
} from '@shared/index';
import { api, resolveArtifactUrl, type DistributionOverviewResponse } from '@/lib/api';
import { useStudioStore } from '@/lib/store';

const PLATFORM_LABELS: Record<PlatformType, string> = {
  youtube_long: 'YouTube Long (16:9)',
  youtube_shorts: 'YouTube Shorts (9:16)',
  tiktok: 'TikTok (Inbox Draft)',
  instagram_reels: 'Instagram Reels',
  facebook_reels: 'Facebook Reels',
};

export interface PublishExportTabProps {
  episodeId?: string | null;
}

export function PublishExportTab({ episodeId }: PublishExportTabProps): React.ReactElement {
  const channels = useStudioStore((s) => s.channels);
  const refreshChannels = useStudioStore((s) => s.refreshChannels);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [overview, setOverview] = useState<DistributionOverviewResponse>({ jobs: [] });
  const [selectedJobId, setSelectedJobId] = useState('');
  const [loading, setLoading] = useState(true);
  const [srtPreview, setSrtPreview] = useState('');
  const [showSrtPreview, setShowSrtPreview] = useState(false);
  const [showLedgerPostMortem, setShowLedgerPostMortem] = useState(false);

  const [auditResult, setAuditResult] = useState<ComplianceAuditResult | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [deletingJobId, setDeletingJobId] = useState<string | null>(null);

  // Create job form
  const [showCreateJob, setShowCreateJob] = useState(false);
  const [newPlatform, setNewPlatform] = useState<PlatformType>('tiktok');
  const [newEpisodeId, setNewEpisodeId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newThumbText, setNewThumbText] = useState('');
  const [newLanguage, setNewLanguage] = useState('vi-VN');
  const [newIsAd, setNewIsAd] = useState(false);
  const [newBrandToggle, setNewBrandToggle] = useState(false);
  const [newDeliveryTier, setNewDeliveryTier] = useState<
    'tier1_api_direct' | 'tier2_webhook' | 'tier3_publish_kit_zip'
  >('tier3_publish_kit_zip');

  // Post-Mortem inputs
  const [pmViews, setPmViews] = useState(0);
  const [pmCtr, setPmCtr] = useState(0);
  const [pmHookRate, setPmHookRate] = useState(0);
  const [pmAvd, setPmAvd] = useState(0);
  const [pmDropSec, setPmDropSec] = useState(0);
  const [pmConversions, setPmConversions] = useState(0);
  const [pmNotes, setPmNotes] = useState('');
  const [submittingPm, setSubmittingPm] = useState(false);
  const [pmResult, setPmResult] = useState<PostMortemResponse | null>(null);

  const allEpisodes = useMemo(
    () =>
      channels.flatMap((c) =>
        c.series.flatMap((s) =>
          s.episodes.map((e) => ({
            ...e,
            channelId: c.id,
            channelName: c.name,
            seriesId: s.id,
            seriesTitle: s.title,
            caseId: s.defaultCaseId,
            audioMode: s.audioMode,
            centerSafeFraming: s.centerSafeFraming,
          })),
        ),
      ),
    [channels],
  );

  const loadOverview = async (): Promise<void> => {
    setLoading(true);
    try {
      const data = await api.getDistributionOverview();
      setOverview(data);
      if (data.jobs.length > 0 && !data.jobs.some((j) => j.id === selectedJobId)) {
        const epMatch = episodeId ? data.jobs.find((j) => j.episodeId === episodeId) : null;
        setSelectedJobId(epMatch?.id ?? data.jobs[0]!.id);
      }
    } catch (err) {
      pushToast({ tone: 'error', title: 'Không thể tải hàng đợi Xuất & Phát Hành', description: err instanceof Error ? err.message : '' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeId]);

  useEffect(() => {
    const preferred =
      (episodeId ? allEpisodes.find((e) => e.id === episodeId) : null) ?? allEpisodes[0];
    if (!newEpisodeId && preferred) {
      setNewEpisodeId(preferred.id);
      setNewTitle(preferred.title);
      setNewThumbText(preferred.thumbnailTitle || '');
    }
  }, [allEpisodes, newEpisodeId, episodeId]);

  const activeJob = useMemo(
    () => overview.jobs.find((j) => j.id === selectedJobId) ?? overview.jobs[0] ?? null,
    [overview.jobs, selectedJobId],
  );

  const activeEpisodeMeta = useMemo(
    () => allEpisodes.find((e) => e.id === (activeJob?.episodeId ?? episodeId)) ?? null,
    [allEpisodes, activeJob?.episodeId, episodeId],
  );

  useEffect(() => {
    if (!activeJob) return;
    setAuditResult(null);
    setPmResult(null);
    if (activeJob.metrics) {
      setPmViews(activeJob.metrics.views);
      setPmCtr(activeJob.metrics.ctrPct);
      setPmHookRate(activeJob.metrics.hookRate3sPct);
      setPmAvd(activeJob.metrics.avgViewDurationPct);
      setPmDropSec(activeJob.metrics.dropOffSecond);
      setPmConversions(activeJob.metrics.conversionCount);
    } else {
      setPmViews(0);
      setPmCtr(0);
      setPmHookRate(0);
      setPmAvd(0);
      setPmDropSec(0);
      setPmConversions(0);
      setPmNotes('');
    }
    setSrtPreview('');
    setShowSrtPreview(false);
  }, [activeJob]);

  const activeCleanVideoUrl = resolveArtifactUrl(
    activeJob?.videoUrl ||
      activeJob?.videoPath ||
      activeEpisodeMeta?.masterVideoUrl ||
      activeEpisodeMeta?.masterVideoPath ||
      '',
  );
  const activeBurnedVideoUrl = resolveArtifactUrl(
    activeJob?.burnedVideoUrl ||
      activeEpisodeMeta?.burnedMasterVideoUrl ||
      activeEpisodeMeta?.burnedMasterVideoPath ||
      '',
  );
  const activeSrtUrl = resolveArtifactUrl(
    activeJob?.srtUrl || activeJob?.srtPath || activeEpisodeMeta?.srtPath || '',
  );
  const activeAssUrl = resolveArtifactUrl(
    activeJob?.assUrl ||
      activeEpisodeMeta?.subtitlesAssUrl ||
      activeEpisodeMeta?.subtitlesAssPath ||
      '',
  );

  const handleToggleSrtPreview = async (): Promise<void> => {
    if (showSrtPreview) {
      setShowSrtPreview(false);
      return;
    }
    setShowSrtPreview(true);
    if (!srtPreview && activeSrtUrl) {
      try {
        const res = await fetch(activeSrtUrl);
        if (res.ok) setSrtPreview(await res.text());
      } catch {
        setSrtPreview('');
      }
    }
  };

  const handleRunComplianceAudit = async (): Promise<void> => {
    if (!activeJob) return;
    setAuditing(true);
    try {
      const existingKeys = overview.jobs
        .filter((j) => j.id !== activeJob.id)
        .map((j) => `${j.platformAccountId ?? j.platform}:${j.languageCode}:${j.episodeId}`);
      const res = await api.auditCompliance({
        episodeId: activeJob.episodeId,
        seriesId: activeEpisodeMeta?.seriesId,
        caseId: activeEpisodeMeta?.caseId ?? 'C1',
        platform: activeJob.platform,
        title: activeJob.title,
        scriptText: activeEpisodeMeta?.scriptText || activeJob.description,
        thumbnailText: activeJob.thumbnailText,
        languageCode: activeJob.languageCode,
        regionCode: activeJob.regionCode,
        platformAccountId: activeJob.platformAccountId ?? undefined,
        privacyStatus: activeJob.privacyStatus,
        commercialDisclosure: activeJob.commercialDisclosure,
        usesFlowUiRender: Boolean(
          activeJob.usesFlowUiRender ??
            (activeJob.complianceFlags ? !activeJob.complianceFlags.vnWatermarkSafe : false),
        ),
        targetMarketVietnam: activeJob.regionCode === 'VN',
        centerSafeFraming: activeEpisodeMeta?.centerSafeFraming ?? true,
        audioMode: activeEpisodeMeta?.audioMode ?? 'voiceover_first',
        existingAccountPublishKeys: existingKeys,
      });
      setAuditResult(res);
      pushToast({
        tone: res.passed ? 'success' : 'warning',
        title: res.passed
          ? 'Compliance VN & FTC ĐẠT'
          : `Phát hiện ${res.flags.blockedReasons.length} lỗi chặn xuất bản`,
      });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Kiểm định Compliance thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setAuditing(false);
    }
  };

  const handlePublish = async (jobId: string): Promise<void> => {
    setPublishingId(jobId);
    try {
      const updated = await api.publishDistributionJob(jobId);
      await loadOverview();
      pushToast({
        tone: 'success',
        title: `Đã xử lý phát hành (${updated.status})`,
        description: updated.platform.startsWith('youtube')
          ? `YouTube khóa an toàn privacyStatus: "${updated.privacyStatus}"`
          : 'Đã ghi nhận lịch phát hành / Publish Kit.',
      });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Phát hành thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setPublishingId(null);
    }
  };

  const handleDownloadKit = async (jobId: string): Promise<void> => {
    try {
      await api.downloadPublishKit(jobId);
      pushToast({ tone: 'success', title: 'Đã tải PublishKit.zip' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Tải PublishKit.zip thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  const handleDeleteJob = async (jobId: string): Promise<void> => {
    setDeletingJobId(jobId);
    try {
      await api.deleteDistributionJob(jobId);
      if (selectedJobId === jobId) setSelectedJobId('');
      await loadOverview();
      pushToast({ tone: 'info', title: 'Đã xóa lệnh phân phối' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Xóa lệnh phân phối thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setDeletingJobId(null);
    }
  };

  const handleCreateJob = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    const ep = allEpisodes.find((x) => x.id === newEpisodeId);
    if (!ep || !newTitle.trim()) return;
    try {
      const created = await api.createDistributionJob({
        episodeId: ep.id,
        channelId: ep.channelId,
        platform: newPlatform,
        languageCode: newLanguage,
        regionCode: newLanguage === 'vi-VN' ? 'VN' : 'US',
        title: newTitle.trim(),
        description: ep.synopsis || ep.hookText,
        hashtags: newIsAd ? ['#Ad', '#AIGenerated'] : ['#FlowForgeStudio'],
        thumbnailText: newThumbText.trim(),
        videoPath: ep.masterVideoPath ?? '',
        srtPath: ep.srtPath ?? null,
        deliveryTier: newDeliveryTier,
        privacyStatus: 'private',
        commercialDisclosure: {
          isCommercialAd: newIsAd,
          brandContentToggle: newBrandToggle,
          hasAdHashtag: newIsAd,
          containsSyntheticMedia: true,
          isAigc: true,
          testimonialStyle: newIsAd ? 'honest_product_demo' : 'editorial_story',
          ymylCategory: 'none',
        },
      });
      await loadOverview();
      setSelectedJobId(created.id);
      setShowCreateJob(false);
      pushToast({ tone: 'success', title: `Đã thêm lịch phân phối (${PLATFORM_LABELS[created.platform]})` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Tạo lệnh phân phối thất bại', description: err instanceof Error ? err.message : '' });
    }
  };

  const handleSubmitPostMortem = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!activeJob) return;
    setSubmittingPm(true);
    try {
      const res = await api.submitPostMortem(activeJob.id, {
        metrics: {
          views: pmViews,
          ctrPct: pmCtr,
          hookRate3sPct: pmHookRate,
          avgViewDurationPct: pmAvd,
          dropOffSecond: pmDropSec,
          conversionCount: pmConversions,
          recordedAt: new Date().toISOString(),
        },
        directorObservations: pmNotes,
      });
      setPmResult(res);
      await Promise.all([loadOverview(), refreshChannels()]);
      pushToast({ tone: 'success', title: 'Đã ghi Post-Mortem Tuning cho Tập N+1' });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Gửi Post-Mortem thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setSubmittingPm(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Active Publish Job Actions + Direct Downloads */}
      {activeJob && (
        <div className="space-y-4 rounded-[12px] border border-[#E2E8F0] bg-white/95 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#047857]">
                  {PLATFORM_LABELS[activeJob.platform]}
                </span>
                <span className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 font-mono text-[13px] font-semibold text-[#475569]">
                  {activeJob.deliveryTier}
                </span>
                {(activeJob.platform === 'youtube_long' || activeJob.platform === 'youtube_shorts') && (
                  <span className="inline-flex items-center gap-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-mono text-[13px] font-bold text-[#047857]">
                    <Lock className="h-3.5 w-3.5" /> privacy: {activeJob.privacyStatus}
                  </span>
                )}
              </div>
              <h3 className="mt-2 font-display text-lg font-bold text-[#0F172A]">{activeJob.title}</h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={auditing}
                onClick={() => void handleRunComplianceAudit()}
                className="btn-secondary min-h-[40px] px-3.5 py-1.5 text-sm"
              >
                <ShieldCheck className="h-4 w-4 text-[#047857]" />
                <span>{auditing ? 'Đang kiểm...' : 'Kiểm Compliance VN / FTC'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadKit(activeJob.id)}
                className="btn-primary min-h-[40px] px-4 py-1.5 text-sm"
              >
                <Download className="h-4 w-4" />
                <span>Tải PublishKit.zip</span>
              </button>
              <button
                type="button"
                disabled={publishingId === activeJob.id}
                onClick={() => void handlePublish(activeJob.id)}
                className="btn-secondary min-h-[40px] border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-1.5 text-sm text-[#C2410C]"
              >
                <Send className="h-4 w-4 text-[#EA580C]" />
                <span>{publishingId === activeJob.id ? 'Đang gửi...' : 'Đẩy Draft / Phát hành'}</span>
              </button>
            </div>
          </div>

          {/* Direct File Downloads Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              {activeCleanVideoUrl && (
                <a href={activeCleanVideoUrl} download className="rounded-[7px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-1 font-mono text-[13px] font-bold text-[#C2410C] hover:bg-[#FFEDD5]">
                  ↓ MP4 Sạch
                </a>
              )}
              {activeBurnedVideoUrl && (
                <a href={activeBurnedVideoUrl} download className="rounded-[7px] border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-1 font-mono text-[13px] font-bold text-[#047857] hover:bg-[#D1FAE5]">
                  ↓ MP4 Đốt Phụ Đề (.ass)
                </a>
              )}
              {activeSrtUrl && (
                <a href={activeSrtUrl} download className="rounded-[7px] border border-[#BAE6FD] bg-[#F0F9FF] px-3 py-1 font-mono text-[13px] font-bold text-[#0369A1] hover:bg-[#E0F2FE]">
                  ↓ .srt
                </a>
              )}
              {activeAssUrl && (
                <a href={activeAssUrl} download className="rounded-[7px] border border-[#E2E8F0] bg-white px-3 py-1 font-mono text-[13px] font-bold text-[#0F172A] hover:bg-[#F1F5F9]">
                  ↓ .ass
                </a>
              )}
              {!activeCleanVideoUrl && !activeBurnedVideoUrl && (
                <span className="text-[13.5px] text-[#64748B]">
                  Chưa xuất MasterVideo.mp4 — hãy render ở Tab 3 (Hậu Kỳ NLE) trước.
                </span>
              )}
            </div>
            {activeSrtUrl && (
              <button
                type="button"
                onClick={() => void handleToggleSrtPreview()}
                className="inline-flex cursor-pointer items-center gap-1.5 text-[13.5px] font-semibold text-[#0369A1] hover:underline"
              >
                <FileText className="h-4 w-4" />
                <span>{showSrtPreview ? 'Ẩn xem .srt' : 'Xem nhanh .srt'}</span>
              </button>
            )}
          </div>

          {showSrtPreview && (
            <pre className="max-h-40 overflow-auto rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-[13px] leading-relaxed text-[#0F172A]">
              {srtPreview || '(File .srt trống)'}
            </pre>
          )}

          {auditResult && (
            <div className={`rounded-[10px] border p-4 text-sm ${auditResult.passed ? 'border-[#A7F3D0] bg-[#ECFDF5]/90' : 'border-[#FECACA] bg-[#FEF2F2]/90'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                <span className="flex items-center gap-2">
                  {auditResult.passed ? (
                    <CheckCircle2 className="h-5 w-5 text-[#047857]" />
                  ) : (
                    <ShieldAlert className="h-5 w-5 text-[#DC2626]" />
                  )}
                  {auditResult.passed ? 'Đạt chuẩn Compliance VN & Anti-Slop 2026' : 'BỊ CHẶN — Cần xử lý trước khi đăng'}
                </span>
                <span className="rounded border border-[#E2E8F0] bg-white px-2.5 py-0.5 font-mono text-[13px] text-[#0369A1]">
                  Originality: {auditResult.antiSlop.originalityScore.toFixed(0)}% · Dup:{' '}
                  {auditResult.flags.samePlatformDuplicateSafe ? 'OK' : 'BLOCKED'}
                </span>
              </div>
              {auditResult.issues.length > 0 && (
                <div className="mt-2.5 space-y-1.5">
                  {auditResult.issues.map((iss, idx) => (
                    <div key={idx} className="rounded border border-[#E2E8F0] bg-white px-3 py-2 text-[13.5px]">
                      <span className="font-mono font-bold text-[#C2410C]">[{iss.code}]</span> {iss.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Platform Draft / Publish Queue */}
      <div className="space-y-3.5 rounded-[12px] border border-[#E2E8F0] bg-white/95 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-display text-base font-bold text-[#0F172A]">
            <Send className="h-4 w-4 text-[#EA580C]" />
            <span>Hàng Đợi Phát Hành Đa Nền Tảng ({overview.jobs.length})</span>
          </div>
          <button
            type="button"
            onClick={() => setShowCreateJob((v) => !v)}
            className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-sm"
          >
            <Plus className="h-4 w-4 text-[#EA580C]" /> Thêm lịch phát hành
          </button>
        </div>

        {showCreateJob && (
          <form onSubmit={handleCreateJob} className="space-y-3 rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/50 p-4">
            <select
              value={newEpisodeId}
              onChange={(e) => {
                setNewEpisodeId(e.target.value);
                const ep = allEpisodes.find((x) => x.id === e.target.value);
                if (ep) {
                  setNewTitle(ep.title);
                  setNewThumbText(ep.thumbnailTitle || '');
                }
              }}
              className="input-control w-full bg-white text-sm"
            >
              {allEpisodes.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  [{ep.channelName}] E{ep.episodeNumber}: {ep.title}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <select value={newPlatform} onChange={(e) => setNewPlatform(e.target.value as PlatformType)} className="input-control bg-white text-sm">
                <option value="youtube_long">YouTube Long</option>
                <option value="youtube_shorts">YouTube Shorts</option>
                <option value="tiktok">TikTok Draft</option>
                <option value="instagram_reels">Instagram Reels</option>
                <option value="facebook_reels">Facebook Reels</option>
              </select>
              <select value={newLanguage} onChange={(e) => setNewLanguage(e.target.value)} className="input-control bg-white font-mono text-sm">
                <option value="vi-VN">vi-VN</option>
                <option value="en-US">en-US</option>
                <option value="ja-JP">ja-JP</option>
              </select>
              <select
                value={newDeliveryTier}
                onChange={(e) => setNewDeliveryTier(e.target.value as 'tier1_api_direct' | 'tier2_webhook' | 'tier3_publish_kit_zip')}
                className="input-control bg-white text-sm"
              >
                <option value="tier3_publish_kit_zip">PublishKit ZIP</option>
                <option value="tier2_webhook">Postiz/n8n Webhook</option>
                <option value="tier1_api_direct">API Direct</option>
              </select>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <input type="text" required value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Tiêu đề đăng tải..." className="input-control bg-white text-sm sm:col-span-2" />
              <input type="text" value={newThumbText} onChange={(e) => setNewThumbText(e.target.value)} placeholder="Thumbnail (≤4 từ)" className="input-control bg-white text-sm" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-4 text-sm">
                <label className="flex cursor-pointer items-center gap-1.5 font-semibold">
                  <input type="checkbox" checked={newIsAd} onChange={(e) => setNewIsAd(e.target.checked)} className="h-4 w-4 accent-[#FF5A1F]" />
                  Quảng cáo C3 (#Ad)
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 font-semibold">
                  <input type="checkbox" checked={newBrandToggle} onChange={(e) => setNewBrandToggle(e.target.checked)} className="h-4 w-4 accent-[#FF5A1F]" />
                  brand_content_toggle
                </label>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setShowCreateJob(false)} className="btn-secondary min-h-[36px] px-3 text-sm">Hủy</button>
                <button type="submit" className="btn-primary min-h-[36px] px-4 text-sm">Tạo lệnh</button>
              </div>
            </div>
          </form>
        )}

        {loading && overview.jobs.length === 0 ? (
          <div className="py-6 text-center text-sm text-[#64748B]">Đang tải danh sách phát hành...</div>
        ) : overview.jobs.length === 0 ? (
          <div className="rounded-[10px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center text-sm text-[#64748B]">
            Chưa có lịch phát hành nào. Bấm <strong>&ldquo;Thêm lịch phát hành&rdquo;</strong> để đóng gói PublishKit.zip.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {overview.jobs.map((job) => {
              const active = job.id === activeJob?.id;
              return (
                <div
                  key={job.id}
                  className={`rounded-[10px] border p-3.5 transition-all ${
                    active ? 'border-[#FF5A1F] bg-[#FFF7ED]/90 shadow-[inset_3px_0_0_#FF5A1F]' : 'border-[#E2E8F0] bg-white hover:border-[#FDBA74]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button type="button" onClick={() => setSelectedJobId(job.id)} className="cursor-pointer font-mono text-sm font-bold text-[#C2410C]">
                      {PLATFORM_LABELS[job.platform]}
                    </button>
                    <div className="flex items-center gap-1.5">
                      <span className={`rounded border px-2 py-0.5 font-mono text-[13px] font-bold ${job.status === 'published' ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]' : job.status === 'blocked_compliance' ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]' : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'}`}>
                        {job.status}
                      </span>
                      <button type="button" disabled={deletingJobId === job.id} onClick={() => void handleDeleteJob(job.id)} title="Xóa" className="cursor-pointer rounded p-1 text-[#64748B] hover:text-[#DC2626]">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  <button type="button" onClick={() => setSelectedJobId(job.id)} className="mt-1.5 block w-full cursor-pointer text-left">
                    <div className="line-clamp-1 font-display text-[15px] font-bold text-[#0F172A]">{job.title}</div>
                    <div className="mt-1 font-mono text-[13px] text-[#64748B]">
                      {job.languageCode} · {job.privacyStatus}
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Collapsed Accordion: Cost Ledger & AI Post-Mortem */}
      <div className="rounded-[12px] border border-[#E2E8F0] bg-white/90 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowLedgerPostMortem((v) => !v)}
          className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-[#FFF7ED]/60"
        >
          <span className="flex items-center gap-2 font-display text-[15px] font-bold text-[#0F172A]">
            <BarChart3 className="h-4 w-4 text-[#047857]" />
            <span>Chi phí &amp; Post-Mortem (Tập N+1)</span>
            {overview.ledger && (
              <span className="font-mono text-[13px] font-semibold text-[#64748B]">
                · ${overview.ledger.totalEstimatedUsd.toFixed(2)} · {overview.ledger.totalFlowCredits} cr
              </span>
            )}
          </span>
          {showLedgerPostMortem ? <ChevronUp className="h-4 w-4 text-[#64748B]" /> : <ChevronDown className="h-4 w-4 text-[#64748B]" />}
        </button>

        {showLedgerPostMortem && (
          <div className="grid grid-cols-1 gap-5 border-t border-[#E2E8F0] p-5 xl:grid-cols-2">
            {/* Cost & Watermark Ledger */}
            <div className="space-y-3">
              <div className="text-sm font-bold text-[#0F172A]">Sổ Cái Chi Phí &amp; Watermark VN</div>
              {overview.ledger && (
                <div className="grid grid-cols-2 gap-2.5 font-mono text-sm">
                  <div className="rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5] p-3">
                    <div className="text-[13px] text-[#047857]">API USD</div>
                    <div className="text-lg font-bold">${overview.ledger.totalEstimatedUsd.toFixed(2)}</div>
                  </div>
                  <div className="rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] p-3">
                    <div className="text-[13px] text-[#C2410C]">Flow Credits</div>
                    <div className="text-lg font-bold">{overview.ledger.totalFlowCredits} cr</div>
                  </div>
                </div>
              )}
              {overview.ledger && overview.ledger.entries.length > 0 && (
                <div className="max-h-48 overflow-auto rounded-[8px] border border-[#E2E8F0]">
                  <table className="w-full text-left text-[13.5px]">
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {overview.ledger.entries.map((entry) => (
                        <tr key={entry.runId}>
                          <td className="px-3 py-2 font-mono font-bold text-[#C2410C]">{entry.caseId}</td>
                          <td className="px-3 py-2 font-mono">${entry.costUsd.toFixed(2)} · {entry.flowCredits} cr</td>
                          <td className="px-3 py-2 text-right">
                            {entry.vnWatermarkSafe ? (
                              <span className="text-[#047857] font-semibold">Sạch</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[#C2410C] font-semibold">
                                <AlertTriangle className="h-3.5 w-3.5" /> Rủi ro WM
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* AI Post-Mortem Loop */}
            {activeJob && (
              <form onSubmit={handleSubmitPostMortem} className="space-y-3">
                <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                  <TrendingUp className="h-4 w-4 text-[#EA580C]" /> AI Post-Mortem → Tập N+1
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[13px] font-semibold text-[#64748B]">Views</label>
                    <input type="number" min={0} value={pmViews} onChange={(e) => setPmViews(Number(e.target.value))} className="input-control min-h-[36px] w-full font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-[13px] font-semibold text-[#64748B]">CTR %</label>
                    <input type="number" step="0.1" min={0} max={100} value={pmCtr} onChange={(e) => setPmCtr(Number(e.target.value))} className="input-control min-h-[36px] w-full font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-[13px] font-semibold text-[#64748B]">3s Hook %</label>
                    <input type="number" step="0.1" min={0} max={100} value={pmHookRate} onChange={(e) => setPmHookRate(Number(e.target.value))} className="input-control min-h-[36px] w-full font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-[13px] font-semibold text-[#64748B]">AVD %</label>
                    <input type="number" step="0.1" min={0} max={100} value={pmAvd} onChange={(e) => setPmAvd(Number(e.target.value))} className="input-control min-h-[36px] w-full font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-[13px] font-semibold text-[#64748B]">Tụt view (s)</label>
                    <input type="number" step="0.1" min={0} value={pmDropSec} onChange={(e) => setPmDropSec(Number(e.target.value))} className="input-control min-h-[36px] w-full font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-[13px] font-semibold text-[#64748B]">Chuyển đổi</label>
                    <input type="number" min={0} value={pmConversions} onChange={(e) => setPmConversions(Number(e.target.value))} className="input-control min-h-[36px] w-full font-mono text-sm" />
                  </div>
                </div>
                <input
                  type="text"
                  value={pmNotes}
                  onChange={(e) => setPmNotes(e.target.value)}
                  placeholder="Ghi chú đạo diễn về biểu đồ giữ chân..."
                  className="input-control min-h-[38px] w-full text-sm"
                />
                <button type="submit" disabled={submittingPm} className="btn-primary min-h-[38px] w-full text-sm">
                  <Sparkles className="h-4 w-4" />
                  <span>{submittingPm ? 'Đang phân tích...' : 'Chạy Post-Mortem → Tập N+1'}</span>
                </button>
                {pmResult && (
                  <div className="rounded-[9px] border border-[#A7F3D0] bg-[#ECFDF5] p-3 text-[13.5px] text-[#047857]">
                    <strong>Tuning mới (Hook ≤ {pmResult.nextEpisodeTuning.targetHookWordsMax} từ):</strong>{' '}
                    {pmResult.nextEpisodeTuning.hookPacingAdjustment}
                  </div>
                )}
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
