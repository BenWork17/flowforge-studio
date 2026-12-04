import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  FileText,
  Film,
  Globe,
  Lock,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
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

export function DistributionPage(): React.ReactElement {
  const channels = useStudioStore((s) => s.channels);
  const refreshChannels = useStudioStore((s) => s.refreshChannels);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [overview, setOverview] = useState<DistributionOverviewResponse>({ jobs: [] });
  const [selectedJobId, setSelectedJobId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [srtPreview, setSrtPreview] = useState<string>('');

  // Compliance Audit state
  const [auditResult, setAuditResult] = useState<ComplianceAuditResult | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [publishingId, setPublishingId] = useState<string | null>(null);

  // Create Distribution Job quick form
  const [showCreateJob, setShowCreateJob] = useState(false);
  const [newPlatform, setNewPlatform] = useState<PlatformType>('tiktok');
  const [newEpisodeId, setNewEpisodeId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newThumbText, setNewThumbText] = useState('PHIN LẠNH 250ML');
  const [newLanguage, setNewLanguage] = useState('vi-VN');
  const [newIsAd, setNewIsAd] = useState(false);
  const [newBrandToggle, setNewBrandToggle] = useState(false);
  const [newDeliveryTier, setNewDeliveryTier] = useState<
    'tier1_api_direct' | 'tier2_webhook' | 'tier3_publish_kit_zip'
  >('tier3_publish_kit_zip');

  // Post-Mortem Analytics Loop Form
  const [pmViews, setPmViews] = useState(42800);
  const [pmCtr, setPmCtr] = useState(5.2);
  const [pmHookRate, setPmHookRate] = useState(54.0);
  const [pmAvd, setPmAvd] = useState(46.5);
  const [pmDropSec, setPmDropSec] = useState(3.8);
  const [pmConversions, setPmConversions] = useState(14);
  const [pmNotes, setPmNotes] = useState(
    'Người xem rớt ở giây thứ 4 khi chữ giới thiệu chậm; cần đẩy hành động lên 0.0s và rút ngắn Hook dưới 10 từ.',
  );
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
        setSelectedJobId(data.jobs[0]!.id);
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không thể tải hàng đợi Phân phối',
        description: err instanceof Error ? err.message : 'Lỗi kết nối /api/distribution.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!newEpisodeId && allEpisodes[0]?.id) {
      setNewEpisodeId(allEpisodes[0].id);
      setNewTitle(allEpisodes[0].title);
    }
  }, [allEpisodes, newEpisodeId]);

  const activeJob = useMemo(
    () => overview.jobs.find((j) => j.id === selectedJobId) ?? overview.jobs[0] ?? null,
    [overview.jobs, selectedJobId],
  );

  const activeEpisodeMeta = useMemo(
    () => allEpisodes.find((e) => e.id === activeJob?.episodeId) ?? null,
    [allEpisodes, activeJob?.episodeId],
  );

  // Sync Post-Mortem inputs & fetch SRT text preview when activeJob changes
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
    }

    const srtSource = activeJob.srtUrl || activeJob.srtPath || activeEpisodeMeta?.srtPath;
    if (srtSource) {
      fetch(resolveArtifactUrl(srtSource))
        .then((r) => (r.ok ? r.text() : ''))
        .then((txt) => setSrtPreview(txt))
        .catch(() => setSrtPreview(''));
    } else {
      setSrtPreview('');
    }
  }, [activeJob, activeEpisodeMeta?.srtPath]);

  const activeVideoUrl = resolveArtifactUrl(
    activeJob?.videoUrl || activeJob?.videoPath || activeEpisodeMeta?.masterVideoPath || '',
  );
  const activeSrtUrl = resolveArtifactUrl(
    activeJob?.srtUrl || activeJob?.srtPath || activeEpisodeMeta?.srtPath || '',
  );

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
        usesFlowUiRender: false,
        targetMarketVietnam: activeJob.regionCode === 'VN',
        centerSafeFraming: activeEpisodeMeta?.centerSafeFraming ?? true,
        audioMode: activeEpisodeMeta?.audioMode ?? 'voiceover_first',
        existingAccountPublishKeys: existingKeys,
      });
      setAuditResult(res);
      pushToast({
        tone: res.passed ? 'success' : 'warning',
        title: res.passed
          ? 'Compliance Guard 2026 ĐẠT'
          : `Phát hiện ${res.flags.blockedReasons.length} lỗi chặn xuất bản`,
        description: `YT Privacy: ${res.enforcedPrivacyStatus} · Thumbnail: ${res.flags.thumbnailWordCount} từ`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Kiểm định Compliance thất bại',
        description: err instanceof Error ? err.message : '',
      });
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
        description:
          updated.platform.startsWith('youtube')
            ? `YouTube khóa an toàn privacyStatus: "${updated.privacyStatus}"`
            : 'Đã ghi nhận lịch phát hành / Publish Kit.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Phát hành bị chặn hoặc lỗi',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setPublishingId(null);
    }
  };

  const handleDownloadKit = async (jobId: string): Promise<void> => {
    try {
      await api.downloadPublishKit(jobId);
      pushToast({
        tone: 'success',
        title: 'Đã tải PublishKit.zip',
        description: 'Gồm MasterVideo.mp4, phụ đề .srt tiếng Việt, metadata JSON & EDL.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Tải PublishKit.zip thất bại',
        description: err instanceof Error ? err.message : '',
      });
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
      pushToast({
        tone: 'success',
        title: `Đã thêm lịch phân phối (${PLATFORM_LABELS[created.platform]})`,
        description: `Trạng thái: ${created.status} · Privacy: ${created.privacyStatus}`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Tạo lệnh phân phối thất bại',
        description: err instanceof Error ? err.message : '',
      });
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
      pushToast({
        tone: 'success',
        title: 'Đã cập nhật AI Post-Mortem Tuning sang Tập N+1',
        description: `Đã ghi thẳng vào series.next_episode_tuning_json (${res.nextEpisodeTuning.actionItems.length} hành động tối ưu).`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Gửi Post-Mortem thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setSubmittingPm(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-6 font-sans text-[#1C1917]">
      {/* Main Top Split: Left Queue | Right Master Player, Compliance & Post-Mortem */}
      <div className="grid gap-6 xl:grid-cols-12">
        {/* Left: Multi-Platform Distribution Queue */}
        <section className="flex flex-col space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)] xl:col-span-4">
          <div className="flex items-center justify-between gap-2 border-b border-[#E7E5E4] pb-3.5">
            <div>
              <h2 className="flex items-center gap-2 font-display text-base font-normal text-[#1C1917]">
                <Send className="h-4 w-4 text-[#92400E]" />
                <span>
                  Hàng Đợi Phân Phối (
                  <span className="font-mono tabular-nums">{overview.jobs.length}</span>)
                </span>
              </h2>
              <p className="mt-0.5 text-[11px] text-[#78716C]">
                3 tầng: API Direct · Postiz/n8n Webhook · PublishKit.zip
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreateJob((v) => !v)}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[8px] bg-[#92400E] px-3 py-1.5 text-xs font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#78350F]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Thêm lịch</span>
            </button>
          </div>

          {showCreateJob && (
            <form
              onSubmit={handleCreateJob}
              className="space-y-2.5 rounded-[8px] border border-[#92400E]/30 bg-white p-4 text-xs shadow-[0_4px_16px_rgba(146,64,14,0.10)]"
            >
              <div className="font-display text-sm font-normal text-[#1C1917]">
                Tạo lệnh phân phối đa nền tảng
              </div>
              <select
                value={newEpisodeId}
                onChange={(e) => {
                  setNewEpisodeId(e.target.value);
                  const ep = allEpisodes.find((x) => x.id === e.target.value);
                  if (ep) setNewTitle(ep.title);
                }}
                className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
              >
                {allEpisodes.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    [{ep.channelName}] E{ep.episodeNumber}: {ep.title}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={newPlatform}
                  onChange={(e) => setNewPlatform(e.target.value as PlatformType)}
                  className="rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-2 text-xs text-[#1C1917] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                >
                  <option value="youtube_long">YouTube Long</option>
                  <option value="youtube_shorts">YouTube Shorts</option>
                  <option value="tiktok">TikTok (Inbox Draft)</option>
                  <option value="instagram_reels">Instagram Reels</option>
                  <option value="facebook_reels">Facebook Reels</option>
                </select>
                <select
                  value={newLanguage}
                  onChange={(e) => setNewLanguage(e.target.value)}
                  className="rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-2 font-mono text-xs text-[#1C1917] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                >
                  <option value="vi-VN">vi-VN (VN)</option>
                  <option value="en-US">en-US (Global)</option>
                  <option value="ja-JP">ja-JP (Japan)</option>
                </select>
              </div>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Tiêu đề đăng tải..."
                className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#78716C] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={newThumbText}
                  onChange={(e) => setNewThumbText(e.target.value)}
                  placeholder="Chữ Thumbnail (≤4 từ)"
                  className="rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#78716C] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                />
                <select
                  value={newDeliveryTier}
                  onChange={(e) =>
                    setNewDeliveryTier(
                      e.target.value as 'tier1_api_direct' | 'tier2_webhook' | 'tier3_publish_kit_zip',
                    )
                  }
                  className="rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-2 text-[11px] text-[#1C1917] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                >
                  <option value="tier3_publish_kit_zip">Tier 3: PublishKit ZIP</option>
                  <option value="tier2_webhook">Tier 2: Postiz/n8n Webhook</option>
                  <option value="tier1_api_direct">Tier 1: Official API Direct</option>
                </select>
              </div>
              <div className="flex flex-wrap gap-3 text-xs text-[#1C1917]">
                <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                  <input
                    type="checkbox"
                    checked={newIsAd}
                    onChange={(e) => setNewIsAd(e.target.checked)}
                    className="h-4 w-4 rounded-[4px] accent-[#92400E]"
                  />
                  <span>Quảng cáo C3 (#Ad)</span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                  <input
                    type="checkbox"
                    checked={newBrandToggle}
                    onChange={(e) => setNewBrandToggle(e.target.checked)}
                    className="h-4 w-4 rounded-[4px] accent-[#92400E]"
                  />
                  <span>brand_content_toggle</span>
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateJob(false)}
                  className="rounded-[8px] px-3 py-1.5 text-xs font-medium text-[#78716C] hover:bg-[#F5F5F4] hover:text-[#1C1917]"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="rounded-[8px] bg-[#92400E] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#78350F]"
                >
                  Tạo lệnh
                </button>
              </div>
            </form>
          )}

          {loading && overview.jobs.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#78716C]">Đang tải danh sách phân phối...</div>
          ) : (
            <div className="space-y-2.5">
              {overview.jobs.map((job) => {
                const active = job.id === activeJob?.id;
                const isYt = job.platform === 'youtube_long' || job.platform === 'youtube_shorts';
                return (
                  <button
                    key={job.id}
                    type="button"
                    onClick={() => setSelectedJobId(job.id)}
                    className={`w-full rounded-[8px] border p-3.5 text-left transition-all ${
                      active
                        ? 'border-[#92400E] bg-white shadow-[0_4px_16px_rgba(146,64,14,0.10)] ring-1 ring-[#92400E]/15'
                        : 'border-[#E7E5E4] bg-white/80 hover:border-[#92400E]/45 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold text-[#92400E]">
                        {PLATFORM_LABELS[job.platform]}
                      </span>
                      <span
                        className={`rounded-[4px] border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                          job.status === 'published'
                            ? 'border-[#16A34A]/25 bg-[#16A34A]/12 text-[#15803D]'
                            : job.status === 'blocked_compliance'
                              ? 'border-[#DC2626]/25 bg-[#DC2626]/10 text-[#DC2626]'
                              : 'border-[#D97706]/25 bg-[#D97706]/12 text-[#B45309]'
                        }`}
                      >
                        {job.status}
                      </span>
                    </div>
                    <div className="mt-1.5 line-clamp-2 font-display text-sm font-normal text-[#1C1917]">
                      {job.title}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[10px]">
                      {isYt && (
                        <span className="rounded-[4px] border border-[#16A34A]/25 bg-[#16A34A]/12 px-1.5 py-0.5 font-semibold text-[#15803D]">
                          privacy: {job.privacyStatus}
                        </span>
                      )}
                      {job.commercialDisclosure.containsSyntheticMedia && (
                        <span className="rounded-[4px] border border-[#0284C7]/25 bg-[#0284C7]/10 px-1.5 py-0.5 font-semibold text-[#0369A1]">
                          synthetic_media
                        </span>
                      )}
                      {job.commercialDisclosure.isAigc && (
                        <span className="rounded-[4px] border border-[#92400E]/20 bg-[#FEF3C7] px-1.5 py-0.5 font-semibold text-[#92400E]">
                          is_aigc
                        </span>
                      )}
                      <span className="rounded-[4px] border border-[#E7E5E4] bg-[#F5F5F4] px-1.5 py-0.5 text-[#57534E]">
                        {job.languageCode}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Master Video Player + Platform Compliance Guard + Post-Mortem Loop */}
        <div className="space-y-5 xl:col-span-8">
          {activeJob && (
            <>
              {/* MasterVideo.mp4 Native HTML5 Player + Vietnamese SRT + PublishKit.zip */}
              <section className="space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E7E5E4] pb-3.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-[4px] border border-[#16A34A]/25 bg-[#16A34A]/12 px-2 py-0.5 font-mono text-[11px] font-bold text-[#15803D]">
                        {PLATFORM_LABELS[activeJob.platform]}
                      </span>
                      <span className="rounded-[4px] border border-[#E7E5E4] bg-white px-2 py-0.5 font-mono text-[10px] font-medium text-[#57534E]">
                        {activeJob.deliveryTier}
                      </span>
                      {(activeJob.platform === 'youtube_long' ||
                        activeJob.platform === 'youtube_shorts') && (
                        <span className="inline-flex items-center gap-1 rounded-[4px] border border-[#16A34A]/30 bg-[#16A34A]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#15803D]">
                          <Lock className="h-3 w-3" />
                          privacyStatus: &quot;{activeJob.privacyStatus}&quot;
                        </span>
                      )}
                    </div>
                    <h2 className="mt-2 font-display text-base font-normal text-[#1C1917]">
                      {activeJob.title}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={auditing}
                      onClick={() => void handleRunComplianceAudit()}
                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[#92400E] bg-transparent px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#92400E]/[0.06] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>{auditing ? 'Đang kiểm...' : 'Kiểm Compliance 2026'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadKit(activeJob.id)}
                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[#92400E] bg-transparent px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#92400E]/[0.06]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Tải PublishKit.zip</span>
                    </button>
                    <button
                      type="button"
                      disabled={publishingId === activeJob.id}
                      onClick={() => void handlePublish(activeJob.id)}
                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[#92400E] px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#78350F] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>
                        {publishingId === activeJob.id ? 'Đang gửi...' : 'Phát hành / Đẩy Draft'}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Video Player + SRT Preview Grid */}
                <div className="grid gap-4 lg:grid-cols-12">
                  <div className="space-y-2 lg:col-span-7">
                    <div className="flex items-center justify-between text-xs text-[#78716C]">
                      <span className="flex items-center gap-1.5 font-semibold text-[#1C1917]">
                        <Film className="h-3.5 w-3.5 text-[#92400E]" />
                        Trình phát MasterVideo.mp4 (FFmpeg local ghép thật)
                      </span>
                      {activeVideoUrl && (
                        <a
                          href={activeVideoUrl}
                          download
                          className="font-mono text-[11px] font-semibold text-[#92400E] hover:underline"
                        >
                          Tải MP4 trực tiếp
                        </a>
                      )}
                    </div>
                    {activeVideoUrl ? (
                      <video
                        key={activeVideoUrl}
                        src={activeVideoUrl}
                        controls
                        className="h-60 w-full rounded-[16px] border border-[#E7E5E4] bg-[#1C1917] object-contain shadow-[0_2px_8px_rgba(146,64,14,0.08)]"
                      />
                    ) : (
                      <div className="flex h-60 flex-col items-center justify-center rounded-[16px] border border-dashed border-[#D6D3D1] bg-[#FEF3C7]/35 p-5 text-center text-xs text-[#78716C]">
                        <Film className="h-8 w-8 text-[#92400E]/50" />
                        <div className="mt-2 font-display text-sm font-normal text-[#1C1917]">
                          Chưa có file MasterVideo.mp4 cho lệnh phân phối này
                        </div>
                        <p className="mt-1 max-w-sm text-[11px] text-[#78716C]">
                          Chạy hoàn tất 1 Workflow tại /studio (hoặc duyệt qua /bridge) để FFmpeg local ghép xuất MasterVideo.mp4 + phụ đề .srt tiếng Việt.
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Vietnamese SRT & Platform Guardrails */}
                  <div className="flex flex-col space-y-2.5 lg:col-span-5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 font-semibold text-[#1C1917]">
                        <FileText className="h-3.5 w-3.5 text-[#92400E]" />
                        Phụ đề Tiếng Việt (.srt)
                      </span>
                      {activeSrtUrl && (
                        <a
                          href={activeSrtUrl}
                          download
                          className="font-mono text-[11px] font-semibold text-[#92400E] hover:underline"
                        >
                          Tải .srt
                        </a>
                      )}
                    </div>
                    <pre className="h-36 overflow-auto rounded-[8px] border border-[#E7E5E4] bg-white p-3 font-mono text-[11px] leading-relaxed text-[#1C1917] tabular-nums">
                      {srtPreview ||
                        '1\n00:00:00,000 --> 00:00:03,000\n(Chạy Post-Prod FFmpeg Assembler để xuất phụ đề .srt đồng bộ theo shot)'}
                    </pre>

                    {/* Platform-Specific 2026 Compliance Advisories */}
                    <div className="space-y-1.5 rounded-[8px] border border-[#E7E5E4] bg-white p-3.5 text-[11px]">
                      <div className="font-semibold text-[#1C1917]">
                        Rào chắn nền tảng ({PLATFORM_LABELS[activeJob.platform]})
                      </div>
                      {(activeJob.platform === 'youtube_long' ||
                        activeJob.platform === 'youtube_shorts') && (
                        <div className="text-[#15803D]">
                          ✓ Luật YouTube (02/11/2026): Bắt buộc khóa{' '}
                          <code className="rounded-[4px] border border-[#16A34A]/25 bg-[#16A34A]/10 px-1 py-0.5 font-mono text-[10px]">
                            privacyStatus: &quot;private&quot;
                          </code>{' '}
                          +{' '}
                          <code className="rounded-[4px] border border-[#16A34A]/25 bg-[#16A34A]/10 px-1 py-0.5 font-mono text-[10px]">
                            containsSyntheticMedia: true
                          </code>
                          .
                        </div>
                      )}
                      {activeJob.platform === 'tiktok' && (
                        <div className="text-[#0369A1]">
                          ✓ TikTok Day-1 Inbox Draft +{' '}
                          <code className="rounded-[4px] border border-[#0284C7]/25 bg-[#0284C7]/10 px-1 py-0.5 font-mono text-[10px]">
                            is_aigc: true
                          </code>
                          {activeJob.commercialDisclosure.isCommercialAd
                            ? ' + brand_content_toggle (#Ad)'
                            : ''}
                          .
                        </div>
                      )}
                      {(activeJob.platform === 'instagram_reels' ||
                        activeJob.platform === 'facebook_reels') && (
                        <div className="flex items-start gap-1.5 text-[#B45309]">
                          <Globe className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D97706]" />
                          <span>
                            IG/FB Reels Graph API yêu cầu{' '}
                            <code className="rounded-[4px] border border-[#D97706]/25 bg-[#D97706]/10 px-1 py-0.5 font-mono text-[10px]">
                              is_ai_generated: true
                            </code>{' '}
                            và link video HTTPS công khai (không nhận localhost; hãy dùng PublishKit.zip hoặc Postiz Webhook).
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Live Compliance Audit Results */}
                {auditResult && (
                  <div
                    className={`rounded-[8px] border p-4 text-xs ${
                      auditResult.passed
                        ? 'border-[#16A34A]/30 bg-[#16A34A]/10'
                        : 'border-[#DC2626]/30 bg-[#DC2626]/10'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                      <span className="flex items-center gap-1.5 text-[#1C1917]">
                        {auditResult.passed ? (
                          <CheckCircle2 className="h-4 w-4 text-[#15803D]" />
                        ) : (
                          <ShieldAlert className="h-4 w-4 text-[#DC2626]" />
                        )}
                        {auditResult.passed
                          ? 'Đạt toàn bộ tiêu chuẩn Compliance & Anti-Slop 2026'
                          : 'BỊ CHẶN — Cần khắc phục lỗi trước khi phát hành'}
                      </span>
                      <span className="rounded-[4px] border border-[#E7E5E4] bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[#0369A1] tabular-nums">
                        Originality: {auditResult.antiSlop.originalityScore.toFixed(1)}% · Same-Platform Dup:{' '}
                        {auditResult.flags.samePlatformDuplicateSafe ? 'OK' : 'BLOCKED'}
                      </span>
                    </div>
                    {auditResult.issues.length > 0 && (
                      <div className="mt-2.5 space-y-1.5">
                        {auditResult.issues.map((iss, idx) => (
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

              {/* AI Post-Mortem Analytics Loop -> updates series.next_episode_tuning_json */}
              <section className="space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
                <div className="flex items-center justify-between border-b border-[#E7E5E4] pb-3.5">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[#92400E]/20 bg-[#FEF3C7] text-[#92400E]">
                      <TrendingUp className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="font-display text-base font-normal text-[#1C1917]">
                        AI Post-Mortem Analytics Loop (Phản hồi trực tiếp sang Tập N+1)
                      </h3>
                      <p className="text-xs text-[#78716C]">
                        Nhập chỉ số CTR / 3s Hook Rate / AVD drop-off → hệ thống cập nhật{' '}
                        <code className="rounded-[4px] border border-[#E7E5E4] bg-white px-1 py-0.5 font-mono text-[11px] text-[#92400E]">
                          series.next_episode_tuning_json
                        </code>{' '}
                        tự động điều chỉnh kịch bản tập tiếp theo.
                      </p>
                    </div>
                  </div>
                </div>

                <form onSubmit={handleSubmitPostMortem} className="space-y-3 text-xs">
                  <div className="grid gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#57534E]">Lượt xem (Views)</label>
                      <input
                        type="number"
                        min={0}
                        value={pmViews}
                        onChange={(e) => setPmViews(Number(e.target.value))}
                        className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-2 font-mono text-xs text-[#1C1917] tabular-nums hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#57534E]">CTR (%)</label>
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={100}
                        value={pmCtr}
                        onChange={(e) => setPmCtr(Number(e.target.value))}
                        className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-2 font-mono text-xs text-[#1C1917] tabular-nums hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#57534E]">3s Hook Rate (%)</label>
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={100}
                        value={pmHookRate}
                        onChange={(e) => setPmHookRate(Number(e.target.value))}
                        className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-2 font-mono text-xs text-[#1C1917] tabular-nums hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#57534E]">AVD (%)</label>
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={100}
                        value={pmAvd}
                        onChange={(e) => setPmAvd(Number(e.target.value))}
                        className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-2 font-mono text-xs text-[#1C1917] tabular-nums hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#57534E]">Giây tụt view</label>
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        value={pmDropSec}
                        onChange={(e) => setPmDropSec(Number(e.target.value))}
                        className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-2 font-mono text-xs text-[#1C1917] tabular-nums hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[#57534E]">Chuyển đổi</label>
                      <input
                        type="number"
                        min={0}
                        value={pmConversions}
                        onChange={(e) => setPmConversions(Number(e.target.value))}
                        className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-2 font-mono text-xs text-[#1C1917] tabular-nums hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="text"
                      value={pmNotes}
                      onChange={(e) => setPmNotes(e.target.value)}
                      placeholder="Ghi chú quan sát của Đạo diễn về biểu đồ giữ chân khán giả..."
                      className="flex-1 rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#78716C] hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={submittingPm}
                      className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[#92400E] px-4 py-2 text-xs font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#78350F] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{submittingPm ? 'Đang phân tích...' : 'Chạy Post-Mortem → Tập N+1'}</span>
                    </button>
                  </div>
                </form>

                {pmResult && (
                  <div className="rounded-[8px] border border-[#16A34A]/30 bg-[#16A34A]/10 p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#15803D]">
                        Đã ghi Tuning mới cho Series ({pmResult.seriesId})
                      </span>
                      <span className="rounded-[4px] border border-[#84CC16]/35 bg-[#84CC16]/18 px-2 py-0.5 font-mono text-[11px] font-bold text-[#3F6212] tabular-nums">
                        Hook max: {pmResult.nextEpisodeTuning.targetHookWordsMax} từ/3s
                      </span>
                    </div>
                    <div className="mt-2 space-y-1 text-[#1C1917]">
                      <div>• <strong>Hook:</strong> {pmResult.nextEpisodeTuning.hookPacingAdjustment}</div>
                      <div>• <strong>Tiêu đề:</strong> {pmResult.nextEpisodeTuning.titleDirective}</div>
                      <div>• <strong>Thumbnail:</strong> {pmResult.nextEpisodeTuning.thumbnailDirective}</div>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>

      {/* Bottom: Cost & VN Watermark Ledger */}
      <section className="space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E5E4] pb-3.5">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-[#15803D]" />
            <h2 className="font-display text-base font-normal text-[#1C1917]">
              Sổ Cái Chi Phí Sản Xuất &amp; Minh Bạch Watermark Việt Nam
            </h2>
          </div>
          {overview.ledger && (
            <div className="flex flex-wrap gap-2 font-mono text-xs font-semibold tabular-nums">
              <span className="rounded-[4px] border border-[#16A34A]/25 bg-[#16A34A]/12 px-2.5 py-1 text-[#15803D]">
                Tổng API: ${overview.ledger.totalEstimatedUsd.toFixed(2)}
              </span>
              <span className="rounded-[4px] border border-[#D97706]/25 bg-[#D97706]/12 px-2.5 py-1 text-[#B45309]">
                Flow Credits: {overview.ledger.totalFlowCredits} cr
              </span>
              <span className="rounded-[4px] border border-[#0284C7]/25 bg-[#0284C7]/10 px-2.5 py-1 text-[#0369A1]">
                Sạch Watermark VN: {overview.ledger.cleanApiVideoCount}
              </span>
              {overview.ledger.flowWatermarkRiskCount > 0 && (
                <span className="rounded-[4px] border border-[#DC2626]/25 bg-[#DC2626]/10 px-2.5 py-1 text-[#DC2626]">
                  Cảnh báo Flow UI VN: {overview.ledger.flowWatermarkRiskCount}
                </span>
              )}
            </div>
          )}
        </div>

        {overview.ledger && overview.ledger.entries.length > 0 ? (
          <div className="overflow-x-auto rounded-[8px] border border-[#E7E5E4] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E7E5E4] bg-[#FEF3C7]/45 text-[11px] text-[#57534E]">
                <tr>
                  <th className="px-3.5 py-2.5 font-semibold">Run ID</th>
                  <th className="px-3.5 py-2.5 font-semibold">Case</th>
                  <th className="px-3.5 py-2.5 font-semibold">Chế độ</th>
                  <th className="px-3.5 py-2.5 text-right font-semibold">Ước tính USD</th>
                  <th className="px-3.5 py-2.5 text-right font-semibold">Flow Credits</th>
                  <th className="px-3.5 py-2.5 text-right font-semibold">Watermark VN</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F5F5F4]">
                {overview.ledger.entries.map((entry) => (
                  <tr key={entry.runId} className="bg-white transition-colors hover:bg-[#FEF3C7]/35">
                    <td className="px-3.5 py-2.5 font-mono text-[#57534E] tabular-nums">{entry.runId.slice(0, 10)}</td>
                    <td className="px-3.5 py-2.5 font-mono font-bold text-[#92400E]">{entry.caseId}</td>
                    <td className="px-3.5 py-2.5 font-mono text-[#78716C]">{entry.executionMode}</td>
                    <td className="px-3.5 py-2.5 text-right font-mono font-bold text-[#15803D] tabular-nums">
                      ${entry.costUsd.toFixed(2)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-[#B45309] tabular-nums">
                      {entry.flowCredits} cr
                    </td>
                    <td className="px-3.5 py-2.5 text-right">
                      {entry.vnWatermarkSafe ? (
                        <span className="inline-flex items-center gap-1 rounded-[4px] border border-[#16A34A]/25 bg-[#16A34A]/12 px-2 py-0.5 text-[10px] font-semibold text-[#15803D]">
                          <ShieldCheck className="h-3 w-3" /> Sạch (SynthID ẩn)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-[4px] border border-[#D97706]/25 bg-[#D97706]/12 px-2 py-0.5 text-[10px] font-semibold text-[#B45309]">
                          <AlertTriangle className="h-3 w-3" /> Rủi ro Visible WM
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="rounded-[8px] border border-dashed border-[#D6D3D1] bg-[#FEF3C7]/30 p-5 text-center text-xs text-[#78716C]">
            Chi phí từng phiên chạy Workflow sẽ tự động tổng hợp tại đây kèm cảnh báo Visible Watermark thị trường Việt Nam.
          </div>
        )}
      </section>
    </div>
  );
}
