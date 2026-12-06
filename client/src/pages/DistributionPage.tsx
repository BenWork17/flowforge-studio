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
  const [deletingJobId, setDeletingJobId] = useState<string | null>(null);

  // Create Distribution Job quick form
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

  // Post-Mortem Analytics Loop Form (honest defaults: 0 / empty — never fake demo metrics!)
  const [pmViews, setPmViews] = useState(0);
  const [pmCtr, setPmCtr] = useState(0);
  const [pmHookRate, setPmHookRate] = useState(0);
  const [pmAvd, setPmAvd] = useState(0);
  const [pmDropSec, setPmDropSec] = useState(0);
  const [pmConversions, setPmConversions] = useState(0);
  const [pmNotes, setPmNotes] = useState('');
  const [submittingPm, setSubmittingPm] = useState(false);
  const [pmResult, setPmResult] = useState<PostMortemResponse | null>(null);
  const [videoVariant, setVideoVariant] = useState<'burned' | 'clean'>('burned');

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
      setNewThumbText(allEpisodes[0].thumbnailTitle || '');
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
    } else {
      setPmViews(0);
      setPmCtr(0);
      setPmHookRate(0);
      setPmAvd(0);
      setPmDropSec(0);
      setPmConversions(0);
      setPmNotes('');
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
  const activeVideoUrl =
    videoVariant === 'burned' && activeBurnedVideoUrl
      ? activeBurnedVideoUrl
      : activeCleanVideoUrl || activeBurnedVideoUrl;
  const activeSrtUrl = resolveArtifactUrl(
    activeJob?.srtUrl || activeJob?.srtPath || activeEpisodeMeta?.srtPath || '',
  );
  const activeAssUrl = resolveArtifactUrl(
    activeJob?.assUrl ||
      activeEpisodeMeta?.subtitlesAssUrl ||
      activeEpisodeMeta?.subtitlesAssPath ||
      '',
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
        description:
          'Gồm MasterVideo.mp4 (sạch), bản đốt phụ đề .ass (nếu có), phụ đề .srt/.ass, metadata JSON & EDL.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Tải PublishKit.zip thất bại',
        description: err instanceof Error ? err.message : '',
      });
    }
  };

  const handleDeleteJob = async (jobId: string): Promise<void> => {
    setDeletingJobId(jobId);
    try {
      await api.deleteDistributionJob(jobId);
      if (selectedJobId === jobId) setSelectedJobId('');
      await loadOverview();
      pushToast({ tone: 'info', title: 'Đã xóa lệnh phân phối khỏi hàng đợi' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Xóa lệnh phân phối thất bại',
        description: err instanceof Error ? err.message : '',
      });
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
    <div className="w-full space-y-6 font-sans text-[#0F172A]">
      {/* Main Full-Width 7/5 Split: Left (Player + .srt + Queue) | Right (Cost/VN Ledger + Post-Mortem Loop) */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left Column (7 cols): Video Player + .srt + Multi-Platform Distribution Queue */}
        <div className="space-y-6 xl:col-span-7">
          {activeJob && (
            <section className="glass-card space-y-5 p-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 font-mono text-[13px] font-bold text-[#047857]">
                      {PLATFORM_LABELS[activeJob.platform]}
                    </span>
                    <span className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 font-mono text-[13px] font-semibold text-[#475569]">
                      {activeJob.deliveryTier}
                    </span>
                    {(activeJob.platform === 'youtube_long' ||
                      activeJob.platform === 'youtube_shorts') && (
                      <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 font-mono text-[13px] font-bold text-[#047857]">
                        <Lock className="h-3.5 w-3.5" />
                        privacyStatus: &quot;{activeJob.privacyStatus}&quot;
                      </span>
                    )}
                  </div>
                  <h2 className="mt-2.5 font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
                    {activeJob.title}
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={auditing}
                    onClick={() => void handleRunComplianceAudit()}
                    className="btn-secondary min-h-[42px] shrink-0 whitespace-nowrap px-3.5 py-2 text-[14.5px]"
                  >
                    <ShieldCheck className="h-4 w-4" />
                    <span>{auditing ? 'Đang kiểm...' : 'Kiểm Compliance 2026'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadKit(activeJob.id)}
                    className="btn-secondary min-h-[42px] shrink-0 whitespace-nowrap px-3.5 py-2 text-[14.5px]"
                  >
                    <Download className="h-4 w-4" />
                    <span>Tải PublishKit.zip</span>
                  </button>
                  <button
                    type="button"
                    disabled={publishingId === activeJob.id}
                    onClick={() => void handlePublish(activeJob.id)}
                    className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
                  >
                    <Send className="h-4 w-4" />
                    <span>
                      {publishingId === activeJob.id ? 'Đang gửi...' : 'Phát hành / Đẩy Draft'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={deletingJobId === activeJob.id}
                    onClick={() => void handleDeleteJob(activeJob.id)}
                    title="Xóa lệnh phân phối này"
                    className="inline-flex min-h-[42px] shrink-0 cursor-pointer items-center justify-center rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[#DC2626] transition-colors hover:bg-[#FEE2E2] disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Video Player + Clean vs Subtitled Switcher + SRT/ASS & PublishKit Bundle */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <div className="space-y-3 lg:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[14.5px]">
                    <span className="flex items-center gap-2 font-bold text-[#0F172A]">
                      <Film className="h-4 w-4 text-[#EA580C]" />
                      <span>
                        {videoVariant === 'burned' && activeBurnedVideoUrl
                          ? 'MasterVideo Đốt Phụ Đề (.ass)'
                          : 'MasterVideo.mp4 (Bản Sạch)'}
                      </span>
                    </span>
                    {activeCleanVideoUrl && activeBurnedVideoUrl && (
                      <div className="inline-flex rounded-[7px] border border-[#E2E8F0] bg-[#F1F5F9] p-0.5">
                        <button
                          type="button"
                          onClick={() => setVideoVariant('burned')}
                          className={`cursor-pointer rounded-[6px] px-2.5 py-1 text-[13px] font-bold ${
                            videoVariant === 'burned'
                              ? 'bg-[#FF5A1F] text-white'
                              : 'text-[#475569] hover:text-[#0F172A]'
                          }`}
                        >
                          Đốt phụ đề
                        </button>
                        <button
                          type="button"
                          onClick={() => setVideoVariant('clean')}
                          className={`cursor-pointer rounded-[6px] px-2.5 py-1 text-[13px] font-bold ${
                            videoVariant === 'clean'
                              ? 'bg-[#FF5A1F] text-white'
                              : 'text-[#475569] hover:text-[#0F172A]'
                          }`}
                        >
                          Bản sạch
                        </button>
                      </div>
                    )}
                  </div>
                  {activeVideoUrl ? (
                    <video
                      key={activeVideoUrl}
                      src={activeVideoUrl}
                      controls
                      className="h-64 w-full rounded-[12px] border border-[#E2E8F0] bg-[#0F172A] object-contain shadow-sm"
                    />
                  ) : (
                    <div className="flex h-64 flex-col items-center justify-center rounded-[12px] border border-dashed border-[#CBD5E1] bg-white/75 p-6 text-center">
                      <Film className="h-9 w-9 text-[#EA580C]" />
                      <div className="mt-2.5 font-display text-[1.125rem] font-bold text-[#0F172A]">
                        Chưa có file MasterVideo.mp4 cho lệnh phân phối này
                      </div>
                      <p className="mt-1.5 text-[14.5px] leading-relaxed text-[#475569]">
                        Chạy hoàn tất 1 Workflow tại /studio hoặc Render Hậu Kỳ NLE tại /bridge để FFmpeg xuất MasterVideo.mp4 + phụ đề .srt/.ass tiếng Việt.
                      </p>
                    </div>
                  )}

                  {/* Direct Download Links + Accurate PublishKit.zip Bundle Contents Badge */}
                  <div className="space-y-2 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                    <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
                      {activeCleanVideoUrl && (
                        <a
                          href={activeCleanVideoUrl}
                          download
                          className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-1 font-mono text-[13px] font-bold text-[#C2410C] hover:bg-[#FFEDD5]"
                        >
                          ↓ MP4 Sạch
                        </a>
                      )}
                      {activeBurnedVideoUrl && (
                        <a
                          href={activeBurnedVideoUrl}
                          download
                          className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 font-mono text-[13px] font-bold text-[#047857] hover:bg-[#D1FAE5]"
                        >
                          ↓ MP4 Đốt Phụ Đề (.ass)
                        </a>
                      )}
                      {activeSrtUrl && (
                        <a
                          href={activeSrtUrl}
                          download
                          className="rounded-[6px] border border-[#BAE6FD] bg-[#F0F9FF] px-2.5 py-1 font-mono text-[13px] font-bold text-[#0369A1] hover:bg-[#E0F2FE]"
                        >
                          ↓ .srt
                        </a>
                      )}
                      {activeAssUrl && (
                        <a
                          href={activeAssUrl}
                          download
                          className="rounded-[6px] border border-[#E2E8F0] bg-white px-2.5 py-1 font-mono text-[13px] font-bold text-[#0F172A] hover:bg-[#F1F5F9]"
                        >
                          ↓ .ass
                        </a>
                      )}
                    </div>
                    <div className="font-mono text-[13px] text-[#475569]">
                      Gói <strong className="text-[#0F172A]">PublishKit.zip</strong> đóng gói:{' '}
                      {[
                        activeCleanVideoUrl ? 'MasterVideo.mp4' : null,
                        activeBurnedVideoUrl ? 'MasterVideo_subtitled.mp4' : null,
                        activeSrtUrl ? 'subtitles.srt' : null,
                        activeAssUrl ? 'subtitles.ass' : null,
                        'metadata.json',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                </div>

                {/* Vietnamese SRT & Platform Guardrails */}
                <div className="flex flex-col space-y-3 lg:col-span-5">
                  <div className="flex items-center justify-between text-[14.5px]">
                    <span className="flex items-center gap-2 font-bold text-[#0F172A]">
                      <FileText className="h-4 w-4 text-[#EA580C]" />
                      Phụ đề Tiếng Việt (.srt)
                    </span>
                    {activeSrtUrl && (
                      <a
                        href={activeSrtUrl}
                        download
                        className="font-mono text-sm font-bold text-[#C2410C] hover:underline"
                      >
                        Tải .srt
                      </a>
                    )}
                  </div>
                  <pre className="h-40 overflow-auto rounded-[10px] border border-[#E2E8F0] bg-white/95 p-3.5 font-mono text-[13.5px] leading-relaxed text-[#0F172A] tabular-nums">
                    {srtPreview ||
                      '1\n00:00:00,000 --> 00:00:03,000\n(Chạy Post-Prod FFmpeg Assembler để xuất phụ đề .srt đồng bộ theo shot)'}
                  </pre>

                  {/* Platform-Specific 2026 Compliance Advisories */}
                  <div className="space-y-2 rounded-[10px] border border-[#E2E8F0] bg-white/90 p-4 text-[14px] leading-relaxed">
                    <div className="font-bold text-[#0F172A]">
                      Rào chắn nền tảng ({PLATFORM_LABELS[activeJob.platform]})
                    </div>
                    {(activeJob.platform === 'youtube_long' ||
                      activeJob.platform === 'youtube_shorts') && (
                      <div className="text-[#047857]">
                        ✓ Luật YouTube (02/11/2026): Bắt buộc khóa{' '}
                        <code className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-1.5 py-0.5 font-mono text-[13px] font-semibold">
                          privacyStatus: &quot;private&quot;
                        </code>{' '}
                        +{' '}
                        <code className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-1.5 py-0.5 font-mono text-[13px] font-semibold">
                          containsSyntheticMedia: true
                        </code>
                        .
                      </div>
                    )}
                    {activeJob.platform === 'tiktok' && (
                      <div className="text-[#0369A1]">
                        ✓ TikTok Day-1 Inbox Draft +{' '}
                        <code className="rounded-[6px] border border-[#BAE6FD] bg-[#F0F9FF] px-1.5 py-0.5 font-mono text-[13px] font-semibold">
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
                      <div className="flex items-start gap-2 text-[#C2410C]">
                        <Globe className="mt-0.5 h-4 w-4 shrink-0 text-[#EA580C]" />
                        <span>
                          IG/FB Reels Graph API yêu cầu{' '}
                          <code className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-1.5 py-0.5 font-mono text-[13px] font-semibold">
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
                  className={`rounded-[12px] border p-4 text-[15px] ${
                    auditResult.passed
                      ? 'border-[#A7F3D0] bg-[#ECFDF5]/90'
                      : 'border-[#FECACA] bg-[#FEF2F2]/90'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                    <span className="flex items-center gap-2 text-[#0F172A]">
                      {auditResult.passed ? (
                        <CheckCircle2 className="h-5 w-5 text-[#047857]" />
                      ) : (
                        <ShieldAlert className="h-5 w-5 text-[#DC2626]" />
                      )}
                      {auditResult.passed
                        ? 'Đạt toàn bộ tiêu chuẩn Compliance & Anti-Slop 2026'
                        : 'BỊ CHẶN — Cần khắc phục lỗi trước khi phát hành'}
                    </span>
                    <span className="rounded-[6px] border border-[#E2E8F0] bg-white px-3 py-1 font-mono text-[13.5px] font-bold text-[#0369A1] tabular-nums">
                      Originality: {auditResult.antiSlop.originalityScore.toFixed(1)}% · Same-Platform Dup:{' '}
                      {auditResult.flags.samePlatformDuplicateSafe ? 'OK' : 'BLOCKED'}
                    </span>
                  </div>
                  {auditResult.issues.length > 0 && (
                    <div className="mt-3 space-y-2">
                      {auditResult.issues.map((iss, idx) => (
                        <div
                          key={idx}
                          className="rounded-[10px] border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-[14px]"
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
          )}

          {/* Multi-Platform Distribution Queue */}
          <section className="glass-card space-y-5 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                  <Send className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
                    Hàng Đợi Phân Phối Đa Nền Tảng (
                    <span className="font-mono text-[#C2410C] tabular-nums">{overview.jobs.length}</span>)
                  </h2>
                  <p className="mt-0.5 text-[14.5px] text-[#475569]">
                    3 tầng: API Direct · Postiz/n8n Webhook · PublishKit.zip
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateJob((v) => !v)}
                className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
              >
                <Plus className="h-4 w-4" />
                <span>Thêm lịch</span>
              </button>
            </div>

            {showCreateJob && (
              <form
                onSubmit={handleCreateJob}
                className="space-y-3.5 rounded-[12px] border border-[#FED7AA] bg-white/95 p-5 shadow-sm"
              >
                <div className="font-display text-[1.125rem] font-bold text-[#0F172A]">
                  Tạo lệnh phân phối đa nền tảng
                </div>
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
                  className="input-control min-h-[42px] w-full px-3.5 py-2 text-[15px]"
                >
                  {allEpisodes.map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      [{ep.channelName}] E{ep.episodeNumber}: {ep.title}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <select
                    value={newPlatform}
                    onChange={(e) => setNewPlatform(e.target.value as PlatformType)}
                    className="input-control min-h-[42px] px-3.5 py-2 text-[15px]"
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
                    className="input-control min-h-[42px] px-3.5 py-2 font-mono text-[14.5px]"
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
                  className="input-control min-h-[42px] w-full px-3.5 py-2 text-[15px]"
                />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    type="text"
                    value={newThumbText}
                    onChange={(e) => setNewThumbText(e.target.value)}
                    placeholder="Chữ Thumbnail (≤4 từ)"
                    className="input-control min-h-[42px] px-3.5 py-2 text-[15px]"
                  />
                  <select
                    value={newDeliveryTier}
                    onChange={(e) =>
                      setNewDeliveryTier(
                        e.target.value as 'tier1_api_direct' | 'tier2_webhook' | 'tier3_publish_kit_zip',
                      )
                    }
                    className="input-control min-h-[42px] px-3.5 py-2 text-[14.5px]"
                  >
                    <option value="tier3_publish_kit_zip">Tier 3: PublishKit ZIP</option>
                    <option value="tier2_webhook">Tier 2: Postiz/n8n Webhook</option>
                    <option value="tier1_api_direct">Tier 1: Official API Direct</option>
                  </select>
                </div>
                <div className="flex flex-wrap gap-4 text-[15px] text-[#0F172A]">
                  <label className="flex cursor-pointer items-center gap-2 font-semibold">
                    <input
                      type="checkbox"
                      checked={newIsAd}
                      onChange={(e) => setNewIsAd(e.target.checked)}
                      className="h-[18px] w-[18px] rounded-[4px] accent-[#FF5A1F]"
                    />
                    <span>Quảng cáo C3 (#Ad)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 font-semibold">
                    <input
                      type="checkbox"
                      checked={newBrandToggle}
                      onChange={(e) => setNewBrandToggle(e.target.checked)}
                      className="h-[18px] w-[18px] rounded-[4px] accent-[#FF5A1F]"
                    />
                    <span>brand_content_toggle</span>
                  </label>
                </div>
                <div className="flex justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowCreateJob(false)}
                    className="btn-secondary min-h-[40px] px-4 py-2 text-[14.5px]"
                  >
                    Hủy
                  </button>
                  <button type="submit" className="btn-primary min-h-[40px] px-4 py-2 text-[14.5px]">
                    Tạo lệnh
                  </button>
                </div>
              </form>
            )}

            {loading && overview.jobs.length === 0 ? (
              <div className="p-6 text-center text-[15px] text-[#475569]">Đang tải danh sách phân phối...</div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                {overview.jobs.map((job) => {
                  const active = job.id === activeJob?.id;
                  const isYt = job.platform === 'youtube_long' || job.platform === 'youtube_shorts';
                  return (
                    <div
                      key={job.id}
                      className={`w-full rounded-[12px] border p-4 text-left transition-all ${
                        active
                          ? 'border-[#FF5A1F] bg-[#FFF7ED]/95 shadow-[inset_3px_0_0_#FF5A1F] ring-1 ring-[#FF5A1F]/20'
                          : 'border-[#E2E8F0] bg-white/80 hover:border-[#FDBA74] hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedJobId(job.id)}
                          className="cursor-pointer font-mono text-sm font-bold text-[#C2410C] hover:underline"
                        >
                          {PLATFORM_LABELS[job.platform]}
                        </button>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded-[6px] border px-2.5 py-0.5 font-mono text-[13px] font-bold ${
                              job.status === 'published'
                                ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                                : job.status === 'blocked_compliance'
                                  ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
                                  : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                            }`}
                          >
                            {job.status}
                          </span>
                          <button
                            type="button"
                            disabled={deletingJobId === job.id}
                            onClick={() => void handleDeleteJob(job.id)}
                            title="Xóa lệnh phân phối"
                            className="cursor-pointer rounded-[6px] p-1 text-[#64748B] transition-colors hover:bg-[#FEF2F2] hover:text-[#DC2626] disabled:opacity-50"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedJobId(job.id)}
                        className="mt-2 block w-full cursor-pointer text-left"
                      >
                        <div className="line-clamp-2 font-display text-[1.0625rem] font-bold text-[#0F172A]">
                          {job.title}
                        </div>
                        <div className="mt-2.5 flex flex-wrap gap-1.5 font-mono text-[13px]">
                          {isYt && (
                            <span className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-semibold text-[#047857]">
                              privacy: {job.privacyStatus}
                            </span>
                          )}
                          {job.commercialDisclosure.containsSyntheticMedia && (
                            <span className="rounded-[6px] border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 font-semibold text-[#0369A1]">
                              synthetic_media
                            </span>
                          )}
                          {job.commercialDisclosure.isAigc && (
                            <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 font-semibold text-[#C2410C]">
                              is_aigc
                            </span>
                          )}
                          <span className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 font-medium text-[#475569]">
                            {job.languageCode}
                          </span>
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Column (5 cols): Cost & VN Watermark Ledger + AI Post-Mortem Analytics Loop */}
        <div className="space-y-6 xl:col-span-5">
          {/* Cost & VN Watermark Ledger */}
          <section className="glass-card space-y-5 p-6">
            <div className="flex items-center gap-3 border-b border-[#E2E8F0] pb-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]">
                <BarChart3 className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
                  Sổ Cái Chi Phí &amp; Watermark VN
                </h2>
                <p className="mt-0.5 text-[14.5px] text-[#475569]">
                  Tổng hợp chi phí USD / Flow Credits &amp; trạng thái Visible Watermark
                </p>
              </div>
            </div>

            {overview.ledger && (
              <div className="grid grid-cols-2 gap-3 font-mono tabular-nums">
                <div className="rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5]/85 p-3.5">
                  <div className="text-[13px] font-semibold text-[#047857]">Tổng API USD</div>
                  <div className="mt-1 text-xl font-bold text-[#0F172A]">
                    ${overview.ledger.totalEstimatedUsd.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/90 p-3.5">
                  <div className="text-[13px] font-semibold text-[#C2410C]">Flow Credits</div>
                  <div className="mt-1 text-xl font-bold text-[#0F172A]">
                    {overview.ledger.totalFlowCredits} cr
                  </div>
                </div>
                <div className="rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF]/85 p-3.5">
                  <div className="text-[13px] font-semibold text-[#0369A1]">Sạch Watermark VN</div>
                  <div className="mt-1 text-xl font-bold text-[#0F172A]">
                    {overview.ledger.cleanApiVideoCount}
                  </div>
                </div>
                <div
                  className={`rounded-[10px] border p-3.5 ${
                    overview.ledger.flowWatermarkRiskCount > 0
                      ? 'border-[#FECACA] bg-[#FEF2F2]'
                      : 'border-[#E2E8F0] bg-white/80'
                  }`}
                >
                  <div
                    className={`text-[13px] font-semibold ${
                      overview.ledger.flowWatermarkRiskCount > 0 ? 'text-[#B91C1C]' : 'text-[#475569]'
                    }`}
                  >
                    Cảnh báo Flow UI VN
                  </div>
                  <div className="mt-1 text-xl font-bold text-[#0F172A]">
                    {overview.ledger.flowWatermarkRiskCount}
                  </div>
                </div>
              </div>
            )}

            {overview.ledger && overview.ledger.entries.length > 0 ? (
              <div className="overflow-x-auto rounded-[10px] border border-[#E2E8F0] bg-white/90">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-sm text-[#475569]">
                    <tr>
                      <th className="px-3.5 py-2.5 font-semibold">Run / Case</th>
                      <th className="px-3.5 py-2.5 text-right font-semibold">Chi phí</th>
                      <th className="px-3.5 py-2.5 text-right font-semibold">Watermark VN</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {overview.ledger.entries.map((entry) => (
                      <tr key={entry.runId} className="bg-white/80 transition-colors hover:bg-[#FFF7ED]/60">
                        <td className="px-3.5 py-3">
                          <div className="flex items-center gap-2 font-mono">
                            <span className="font-bold text-[#C2410C]">{entry.caseId}</span>
                            <span className="text-[13.5px] text-[#475569] tabular-nums">
                              {entry.runId.length > 14 ? entry.runId.slice(0, 12) : entry.runId}
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[13px] text-[#475569]">
                            {entry.executionMode}
                          </div>
                        </td>
                        <td className="px-3.5 py-3 text-right font-mono tabular-nums">
                          <div className="font-bold text-[#047857]">${entry.costUsd.toFixed(2)}</div>
                          <div className="text-[13px] font-semibold text-[#C2410C]">
                            {entry.flowCredits} cr
                          </div>
                        </td>
                        <td className="px-3.5 py-3 text-right">
                          {entry.vnWatermarkSafe ? (
                            <span className="inline-flex items-center gap-1 rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 text-[13px] font-semibold text-[#047857]">
                              <ShieldCheck className="h-3.5 w-3.5" /> Sạch
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-1 text-[13px] font-semibold text-[#C2410C]">
                              <AlertTriangle className="h-3.5 w-3.5" /> Rủi ro WM
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-[10px] border border-dashed border-[#CBD5E1] bg-white/75 p-6 text-center text-[15px] text-[#475569]">
                Chi phí từng phiên chạy Workflow sẽ tự động tổng hợp tại đây kèm cảnh báo Visible Watermark thị trường Việt Nam.
              </div>
            )}
          </section>

          {/* AI Post-Mortem Analytics Loop -> updates series.next_episode_tuning_json */}
          {activeJob && (
            <section className="glass-card space-y-5 p-6">
              <div className="flex items-start gap-3 border-b border-[#E2E8F0] pb-4">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                  <TrendingUp className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A]">
                    AI Post-Mortem Analytics Loop
                  </h2>
                  <p className="mt-1 text-[14.5px] leading-relaxed text-[#475569]">
                    Nhập CTR / 3s Hook Rate / AVD → cập nhật thẳng{' '}
                    <code className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-1.5 py-0.5 font-mono text-[13px] font-semibold text-[#C2410C]">
                      series.next_episode_tuning_json
                    </code>{' '}
                    cho Tập N+1.
                  </p>
                </div>
              </div>

              <form onSubmit={handleSubmitPostMortem} className="space-y-4">
                <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block text-[14px] font-semibold text-[#475569]">
                      Lượt xem (Views)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={pmViews}
                      onChange={(e) => setPmViews(Number(e.target.value))}
                      className="input-control min-h-[42px] w-full px-3 py-2 font-mono text-[15px] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[14px] font-semibold text-[#475569]">CTR (%)</label>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      max={100}
                      value={pmCtr}
                      onChange={(e) => setPmCtr(Number(e.target.value))}
                      className="input-control min-h-[42px] w-full px-3 py-2 font-mono text-[15px] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[14px] font-semibold text-[#475569]">
                      3s Hook Rate (%)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      max={100}
                      value={pmHookRate}
                      onChange={(e) => setPmHookRate(Number(e.target.value))}
                      className="input-control min-h-[42px] w-full px-3 py-2 font-mono text-[15px] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[14px] font-semibold text-[#475569]">AVD (%)</label>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      max={100}
                      value={pmAvd}
                      onChange={(e) => setPmAvd(Number(e.target.value))}
                      className="input-control min-h-[42px] w-full px-3 py-2 font-mono text-[15px] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[14px] font-semibold text-[#475569]">
                      Giây tụt view
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      value={pmDropSec}
                      onChange={(e) => setPmDropSec(Number(e.target.value))}
                      className="input-control min-h-[42px] w-full px-3 py-2 font-mono text-[15px] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[14px] font-semibold text-[#475569]">
                      Chuyển đổi
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={pmConversions}
                      onChange={(e) => setPmConversions(Number(e.target.value))}
                      className="input-control min-h-[42px] w-full px-3 py-2 font-mono text-[15px] tabular-nums"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <textarea
                    rows={2}
                    value={pmNotes}
                    onChange={(e) => setPmNotes(e.target.value)}
                    placeholder="Ghi chú quan sát của Đạo diễn về biểu đồ giữ chân khán giả..."
                    className="input-control w-full px-3.5 py-2.5 text-[15px] leading-relaxed"
                  />
                  <button
                    type="submit"
                    disabled={submittingPm}
                    className="btn-primary min-h-[44px] w-full whitespace-nowrap px-4 py-2.5 text-[15px]"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>{submittingPm ? 'Đang phân tích...' : 'Chạy Post-Mortem → Tập N+1'}</span>
                  </button>
                </div>
              </form>

              {pmResult && (
                <div className="rounded-[12px] border border-[#A7F3D0] bg-[#ECFDF5]/90 p-4 text-[14.5px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[#047857]">
                      Đã ghi Tuning mới cho Series ({pmResult.seriesId})
                    </span>
                    <span className="rounded-[6px] border border-[#A7F3D0] bg-white px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#047857] tabular-nums">
                      Hook max: {pmResult.nextEpisodeTuning.targetHookWordsMax} từ/3s
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-1.5 leading-relaxed text-[#0F172A]">
                    <div>
                      • <strong>Hook:</strong> {pmResult.nextEpisodeTuning.hookPacingAdjustment}
                    </div>
                    <div>
                      • <strong>Tiêu đề:</strong> {pmResult.nextEpisodeTuning.titleDirective}
                    </div>
                    <div>
                      • <strong>Thumbnail:</strong> {pmResult.nextEpisodeTuning.thumbnailDirective}
                    </div>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
