import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  Clapperboard,
  Copy,
  Download,
  ExternalLink,
  Film,
  FolderInput,
  FolderOpen,
  FolderSearch,
  Image as ImageIcon,
  Play,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sliders,
  Undo2,
  Upload,
  Webhook,
} from 'lucide-react';
import type { BridgeQueueItem, FlowImportResponse, RenderTake } from '@shared/index';
import { api, resolveArtifactUrl, type BridgeInboxStatus } from '@/lib/api';
import { FLOW_MODE_LABELS } from '@/lib/flow-modes';
import { navigateTo, useRoute } from '@/lib/router';
import { useStudioStore } from '@/lib/store';

type AxisKey =
  | 'character_identity'
  | 'wardrobe_props'
  | 'lighting_palette'
  | 'camera_motion'
  | 'artifacts_text_warp';

const AXIS_DEFINITIONS: Array<{ key: AxisKey; label: string; hint: string }> = [
  { key: 'character_identity', label: '1. Nhận diện nhân vật', hint: 'Khuôn mặt, tóc, tỷ lệ cơ thể khớp Bible' },
  { key: 'wardrobe_props', label: '2. Trang phục & đạo cụ', hint: 'Không biến dạng áo khoác, chip, sản phẩm' },
  { key: 'lighting_palette', label: '3. Ánh sáng & bảng màu', hint: 'Khớp Lighting Lock và nhiệt màu cảnh trước' },
  { key: 'camera_motion', label: '4. Chuyển động camera', hint: 'Mượt, không giật hoặc xoay 360° vỡ hình' },
  { key: 'artifacts_text_warp', label: '5. Sạch lỗi vật lý / chữ', hint: 'Không thừa ngón tay, không méo nhãn / watermark' },
];

const MAX_TAKEOUT_ZIP_BYTES = 250 * 1024 * 1024;
const FOLDER_PICKER_ATTRS = {
  webkitdirectory: '',
  directory: '',
} as React.InputHTMLAttributes<HTMLInputElement>;

type ImporterTab = 'takeout_zip' | 'folder_upload' | 'local_folder';

export function BridgeQaPage(): React.ReactElement {
  const route = useRoute();
  const refreshBridgeQueue = useStudioStore((s) => s.refreshBridgeQueue);
  const refreshExtensionStatus = useStudioStore((s) => s.refreshExtensionStatus);
  const refreshChannels = useStudioStore((s) => s.refreshChannels);
  const health = useStudioStore((s) => s.health);
  const settings = useStudioStore((s) => s.settings);
  const extensionStatus = useStudioStore((s) => s.extensionStatus);
  const channels = useStudioStore((s) => s.channels);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [queue, setQueue] = useState<BridgeQueueItem[]>([]);
  const [inbox, setInbox] = useState<BridgeInboxStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedRunKey, setSelectedRunKey] = useState<string>('');
  const [selectedShotId, setSelectedShotId] = useState<string>('');
  const [copiedShotId, setCopiedShotId] = useState<string | null>(null);

  // Actions state
  const [generatingSample, setGeneratingSample] = useState(false);
  const [uploadingTake, setUploadingTake] = useState(false);
  const [auditingTake, setAuditingTake] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [rerolling, setRerolling] = useState(false);
  const [undoingTake, setUndoingTake] = useState(false);
  const [reassigningTake, setReassigningTake] = useState(false);
  const [reassignTargetShotId, setReassignTargetShotId] = useState('');
  const [dragOver, setDragOver] = useState(false);

  // Google Flow Project / Video Importer state (3 real modes)
  const [importerTab, setImporterTab] = useState<ImporterTab>('takeout_zip');
  const [importSeriesId, setImportSeriesId] = useState<string>('');
  const [importEpisodeId, setImportEpisodeId] = useState<string>('');
  const [importNewEpisodeTitle, setImportNewEpisodeTitle] = useState<string>('');
  const [selectedClipFiles, setSelectedClipFiles] = useState<File[]>([]);
  const [localFolderPath, setLocalFolderPath] = useState<string>('data/flow-inbox');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<FlowImportResponse | null>(null);
  const [zipDragOver, setZipDragOver] = useState(false);

  const allSeries = useMemo(
    () => channels.flatMap((c) => c.series.map((s) => ({ ...s, channelName: c.name }))),
    [channels],
  );
  const selectedImportSeries = useMemo(
    () => allSeries.find((s) => s.id === importSeriesId) ?? allSeries[0] ?? null,
    [allSeries, importSeriesId],
  );

  useEffect(() => {
    if (!importSeriesId && allSeries[0]?.id) {
      setImportSeriesId(allSeries[0].id);
    }
  }, [allSeries, importSeriesId]);

  const extConnected = Boolean(extensionStatus?.connected && !extensionStatus?.stale);
  const extArmed = Boolean(extConnected && extensionStatus?.armedState?.armed);
  const allowedDownloadsDir =
    extensionStatus?.allowedDownloadsDir || settings?.allowedDownloadsDir || 'Downloads';

  // Honest Manual 5-Axis Rubric Sliders (used in Dry-Run — never fabricated!)
  const [manualScores, setManualScores] = useState<Record<AxisKey, number>>({
    character_identity: 8.5,
    wardrobe_props: 8.0,
    lighting_palette: 8.5,
    camera_motion: 8.0,
    artifacts_text_warp: 8.5,
  });
  const [directorNotes, setDirectorNotes] = useState('');
  const [checkedChecklist, setCheckedChecklist] = useState<string[]>([
    'ffprobe_verified',
    'continuity_checked',
    'vn_watermark_reviewed',
  ]);

  const loadBridgeData = async (): Promise<void> => {
    setLoading(true);
    try {
      const [items, inboxStatus] = await Promise.all([
        api.getBridgeQueue(),
        api.getBridgeInbox().catch(() => null),
        refreshExtensionStatus(),
      ]);
      setQueue(items);
      setInbox(inboxStatus);
      await refreshBridgeQueue();

      const qRunId = route.params.get('runId');
      if (qRunId) {
        const match = items.find((i) => i.runId === qRunId);
        if (match) setSelectedRunKey(`${match.runId}:${match.nodeId}`);
      } else if (items.length > 0 && !items.some((i) => `${i.runId}:${i.nodeId}` === selectedRunKey)) {
        setSelectedRunKey(`${items[0]!.runId}:${items[0]!.nodeId}`);
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không thể tải hàng đợi Flow Bridge',
        description: err instanceof Error ? err.message : 'Lỗi kết nối /api/bridge/queue.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBridgeData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeItem: BridgeQueueItem | null = useMemo(
    () =>
      queue.find((i) => `${i.runId}:${i.nodeId}` === selectedRunKey) ?? queue[0] ?? null,
    [queue, selectedRunKey],
  );

  useEffect(() => {
    if (!activeItem) {
      setSelectedShotId('');
      return;
    }
    if (!activeItem.shots.some((s) => s.id === selectedShotId)) {
      setSelectedShotId(activeItem.shots[0]?.id ?? '');
    }
  }, [activeItem, selectedShotId]);

  const activeShot = useMemo(
    () => activeItem?.shots.find((s) => s.id === selectedShotId) ?? activeItem?.shots[0] ?? null,
    [activeItem, selectedShotId],
  );

  const latestTake: RenderTake | null = useMemo(() => {
    if (!activeShot || activeShot.takes.length === 0) return null;
    return activeShot.takes[activeShot.takes.length - 1] ?? null;
  }, [activeShot]);

  const handleDownloadPack = async (): Promise<void> => {
    if (!activeItem) return;
    try {
      await api.downloadFlowProductionPack(activeItem.runId);
      pushToast({
        tone: 'success',
        title: 'Đã tải FlowProductionPack.zip',
        description: 'Gồm manifest.json, shotlist.csv, thư mục prompts/ và ingredients/.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Tải FlowProductionPack.zip thất bại',
        description: err instanceof Error ? err.message : '',
      });
    }
  };

  const handleGenerateSampleTake = async (): Promise<void> => {
    if (!activeItem) return;
    setGeneratingSample(true);
    try {
      const res = await api.generateSampleTake(activeItem.runId, activeShot?.id);
      await loadBridgeData();
      pushToast({
        tone: 'success',
        title: 'FFmpeg local đã tạo clip mẫu & tách last_frame.png',
        description: res.message ?? `Take #${res.take.takeNumber} sẵn sàng kiểm định 5 trục.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Tạo clip mẫu FFmpeg thất bại',
        description: err instanceof Error ? err.message : 'Kiểm tra FFmpeg local.',
      });
    } finally {
      setGeneratingSample(false);
    }
  };

  const handleUploadTakeFile = async (file: File): Promise<void> => {
    if (!activeItem) return;
    setUploadingTake(true);
    try {
      const res = await api.uploadBridgeTake(activeItem.runId, file, activeShot?.id);
      await loadBridgeData();
      pushToast({
        tone: 'success',
        title: `Đã nạp ${file.name} (Take #${res.take.takeNumber})`,
        description: 'FFmpeg đã tự động đo ffprobe metadata và tách last_frame.png.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Upload clip Take thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setUploadingTake(false);
    }
  };

  const handleRunAudit = async (): Promise<void> => {
    if (!latestTake) return;
    setAuditingTake(true);
    try {
      const res = await api.auditTake(latestTake.id, {
        manualScores,
        notes: directorNotes,
        useLiveVisionIfAvailable: Boolean(health?.tracks.geminiApiConfigured),
      });
      await loadBridgeData();
      pushToast({
        tone: 'success',
        title:
          res.audit.mode === 'live_gemini_vision'
            ? `Gemini Vision chấm ${res.audit.overallScore?.toFixed(1) ?? 'N/A'}/10`
            : `Đã lưu bảng chấm Đạo diễn (${res.audit.overallScore?.toFixed(1) ?? 'N/A'}/10) + ffprobe thật`,
        description: res.audit.honestNotice,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Kiểm định Take thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setAuditingTake(false);
    }
  };

  const handleApproveAndResume = async (): Promise<void> => {
    if (!activeItem) return;
    setResuming(true);
    try {
      if (latestTake && latestTake.status !== 'approved') {
        await api.approveTake(latestTake.id, directorNotes);
      }
      const res = await api.resumeRun(activeItem.runId, {
        nodeId: activeItem.nodeId,
        decision: 'approved',
        reviewer: 'Director QA',
        notes: directorNotes || 'Đã duyệt Take & thông qua Gate tại /bridge',
        checkedItems: checkedChecklist,
      });
      await loadBridgeData();
      pushToast({
        tone: 'success',
        title: 'Đã Approve & Nối tiếp DAG thành công!',
        description: `Trạng thái Run hiện tại: ${res.run.status}. Kiểm tra MasterVideo tại /distribution hoặc /studio.`,
      });
      if (res.run.status === 'completed') {
        navigateTo('/distribution');
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Approve & Resume thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setResuming(false);
    }
  };

  const handleTriggerReroll = async (): Promise<void> => {
    if (!latestTake) return;
    setRerolling(true);
    try {
      await api.rerollTake(latestTake.id, directorNotes || 'Đạo diễn yêu cầu re-roll take v2/v3');
      await loadBridgeData();
      pushToast({
        tone: 'warning',
        title: `Đã gắn cờ Re-roll (v${latestTake.takeNumber + 1})`,
        description: 'Tạo take mới từ Google Flow hoặc bấm Tạo clip mẫu FFmpeg local để thay thế.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Trigger Re-roll thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setRerolling(false);
    }
  };

  const handleUndoIngest = async (): Promise<void> => {
    if (!latestTake) return;
    setUndoingTake(true);
    try {
      const res = await api.undoTakeIngest(latestTake.id);
      await loadBridgeData();
      pushToast({
        tone: 'info',
        title: `Đã hoàn tác Take #${latestTake.takeNumber}`,
        description: `Shot trở về trạng thái ${res.shotStatus}. Bạn có thể bắt lại clip khác từ Google Flow.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Hoàn tác Take thất bại',
        description: err instanceof Error ? err.message : 'Không thể gọi undo-ingest.',
      });
    } finally {
      setUndoingTake(false);
    }
  };

  const handleReassignTake = async (): Promise<void> => {
    if (!latestTake || !reassignTargetShotId || reassignTargetShotId === activeShot?.id) return;
    setReassigningTake(true);
    try {
      const res = await api.reassignTake(latestTake.id, { targetShotId: reassignTargetShotId });
      await loadBridgeData();
      setSelectedShotId(res.targetShotId);
      setReassignTargetShotId('');
      pushToast({
        tone: 'success',
        title: `Đã chuyển Take #${latestTake.takeNumber} sang ${res.targetShotCode}`,
        description: 'Metadata shot và trạng thái kiểm định đã được cập nhật.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Chuyển Shot cho Take thất bại',
        description: err instanceof Error ? err.message : 'Không thể gọi reassign.',
      });
    } finally {
      setReassigningTake(false);
    }
  };

  const buildImportTargetOpts = () => ({
    seriesId: selectedImportSeries?.id || undefined,
    episodeId: importEpisodeId || undefined,
    createNewEpisodeTitle: !importEpisodeId && importNewEpisodeTitle.trim()
      ? importNewEpisodeTitle.trim()
      : undefined,
  });

  const handleImportTakeoutZipFile = async (file: File): Promise<void> => {
    if (!file.name.toLowerCase().endsWith('.zip')) {
      pushToast({
        tone: 'warning',
        title: 'Chỉ hỗ trợ tệp nén .zip Google Takeout',
        description: 'Vui lòng chọn tệp .zip xuất từ Google Takeout hoặc chuyển sang tab Chọn thư mục clip.',
      });
      return;
    }
    if (file.size > MAX_TAKEOUT_ZIP_BYTES) {
      pushToast({
        tone: 'warning',
        title: 'Tệp Takeout ZIP vượt quá giới hạn 250 MB',
        description:
          'Hãy giải nén tệp ZIP này trên máy rồi chuyển sang tab "Chọn thư mục clip" hoặc "Quét thư mục cục bộ" để nhập không giới hạn dung lượng.',
      });
      return;
    }
    setImporting(true);
    try {
      const res = await api.importTakeoutZip(file, buildImportTargetOpts());
      setImportResult(res);
      await Promise.all([refreshChannels(), loadBridgeData()]);
      pushToast({
        tone: 'success',
        title: `Đã nhập ${res.totalClipsImported} clip từ Google Takeout ZIP`,
        description: `Tập: ${res.episodeTitle} · ${res.importedBibleAssetsCount} ảnh Bible · Đã trích last_frame.png bằng FFmpeg.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Nhập Google Takeout ZIP thất bại',
        description: err instanceof Error ? err.message : 'Kiểm tra cấu trúc ZIP hợp lệ.',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleImportSelectedClips = async (): Promise<void> => {
    if (selectedClipFiles.length === 0) return;
    setImporting(true);
    try {
      const res = await api.importUploadedClips(selectedClipFiles, buildImportTargetOpts());
      setImportResult(res);
      setSelectedClipFiles([]);
      await Promise.all([refreshChannels(), loadBridgeData()]);
      pushToast({
        tone: 'success',
        title: `Đã nhập ${res.totalClipsImported} clip Google Flow từ thư mục máy`,
        description: `Tập: ${res.episodeTitle} · FFmpeg đã đo ffprobe và tách last_frame.png.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Nhập thư mục clip thất bại',
        description: err instanceof Error ? err.message : 'Vui lòng kiểm tra định dạng clip (.mp4/.webm/.mov).',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleImportLocalFolder = async (): Promise<void> => {
    const trimmed = localFolderPath.trim();
    if (!trimmed) return;
    setImporting(true);
    try {
      const res = await api.importLocalFolder({
        folderPath: trimmed,
        ...buildImportTargetOpts(),
      });
      setImportResult(res);
      await Promise.all([refreshChannels(), loadBridgeData()]);
      pushToast({
        tone: 'success',
        title: `Đã quét & nhập ${res.totalClipsImported} clip từ thư mục cục bộ`,
        description: `Tập: ${res.episodeTitle} · Đã tự động trích last_frame.png và nạp vào SQLite.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Quét thư mục cục bộ bị từ chối hoặc thất bại',
        description:
          err instanceof Error
            ? err.message
            : 'Chỉ cho phép quét data/flow-inbox, data/imports hoặc thư mục Downloads đã cấp phép trong /settings.',
      });
    } finally {
      setImporting(false);
    }
  };

  const toggleCheck = (key: string): void => {
    setCheckedChecklist((prev) =>
      prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key],
    );
  };

  return (
    <div className="w-full space-y-6 font-sans text-[#0F172A]">
      {/* Top Chrome Extension Pairing & Live Armed Status Bar */}
      <section className={extConnected ? 'border-beam p-5' : 'glass-card p-5'}>
        <div className="relative z-[2] flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3.5">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border ${
                extConnected
                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                  : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
              }`}
            >
              <Puzzle className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-2 font-display text-lg font-bold text-[#0F172A]">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                      extConnected
                        ? 'pulse-dot-green bg-[#10B981]'
                        : 'pulse-dot-orange bg-[#FF5A1F]'
                    }`}
                  />
                  {extConnected
                    ? 'Chrome Side-Panel Extension · Đã ghép nối'
                    : 'Chrome Side-Panel Extension · Chưa kết nối'}
                </span>
                {extArmed && (
                  <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#EA580C] bg-[#FF5A1F] px-2.5 py-0.5 font-mono text-[13px] font-bold text-white">
                    <span className="h-2 w-2 rounded-full bg-white" />
                    Armed: {extensionStatus?.armedState?.shotCode ?? 'Shot'}
                  </span>
                )}
                {extensionStatus?.pairedExtensionId && (
                  <span className="rounded-[6px] border border-[#E2E8F0] bg-white px-2.5 py-0.5 font-mono text-[13px] font-semibold text-[#475569]">
                    ID: {extensionStatus.pairedExtensionId.slice(0, 12)}…
                  </span>
                )}
              </div>
              <p className="mt-1 text-[14.5px] leading-snug text-[#475569]">
                {extConnected
                  ? `An toàn ToS 100% — 1-Click điền Prompt vào flow.google + tự bắt clip .mp4 tải về vào thư mục cấp phép (${allowedDownloadsDir}).`
                  : 'Cài đặt tiện ích Chrome MV3 tại d:\\google-flow\\extension và dán Pairing Token trong /settings để điền Prompt 1 chạm & tự bắt clip tải về.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href="https://flow.google/"
              target="_blank"
              rel="noreferrer"
              className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
            >
              <span>Mở Google Flow</span>
              <ExternalLink className="h-4 w-4" />
            </a>
            <button
              type="button"
              onClick={() => navigateTo('/settings')}
              className="btn-secondary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
            >
              <Settings className="h-4 w-4 text-[#EA580C]" />
              <span>{extConnected ? 'Quản lý Token' : 'Ghép nối Token (/settings)'}</span>
            </button>
          </div>
        </div>
      </section>

      {/* New Google Flow Takeout / Folder / Multi-Clip Importer Hub (3 Real Import Modes) */}
      <section className="glass-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
              <FolderInput className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A]">
                Nhập Dự Án / Video từ Google Flow (3 chế độ thật)
              </h2>
              <p className="mt-0.5 text-[14.5px] text-[#475569]">
                Tự động chạy <code className="font-mono font-semibold text-[#C2410C]">ffprobe</code>, trích{' '}
                <code className="font-mono font-semibold text-[#047857]">last_frame.png</code>, đọc metadata prompt &amp; nạp thẳng vào Series/Episode để QA hoặc tái chế Case C5.
              </p>
            </div>
          </div>

          {/* 3 Mode Switcher Pills */}
          <div className="flex flex-wrap items-center gap-1.5 rounded-[10px] border border-[#E2E8F0] bg-[#F1F5F9]/85 p-1">
            {(
              [
                { id: 'takeout_zip' as ImporterTab, label: '1. Google Takeout .zip', icon: Archive },
                { id: 'folder_upload' as ImporterTab, label: '2. Thư mục clip máy', icon: FolderOpen },
                { id: 'local_folder' as ImporterTab, label: '3. Quét thư mục cấp phép', icon: FolderSearch },
              ] as const
            ).map((t) => {
              const TabIcon = t.icon;
              const active = importerTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setImporterTab(t.id)}
                  className={`inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-[8px] px-3.5 py-1.5 text-sm font-semibold transition-all ${
                    active
                      ? 'bg-[#FF5A1F] text-white shadow-xs'
                      : 'text-[#475569] hover:bg-white hover:text-[#0F172A]'
                  }`}
                >
                  <TabIcon className="h-4 w-4 shrink-0" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Target Series / Episode Destination (4 cols) */}
          <div className="space-y-3.5 rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4 xl:col-span-4">
            <div className="text-[15px] font-bold text-[#0F172A]">Đích nhập vào thư viện</div>
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-[#475569]">
                Series đích
              </label>
              <select
                value={selectedImportSeries?.id ?? ''}
                onChange={(e) => {
                  setImportSeriesId(e.target.value);
                  setImportEpisodeId('');
                }}
                className="input-control w-full text-sm"
              >
                {allSeries.length === 0 ? (
                  <option value="">Tự chọn Series mặc định</option>
                ) : (
                  allSeries.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.channelName} · {s.title}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-semibold text-[#475569]">
                Tập đích (hoặc tạo tập mới)
              </label>
              <select
                value={importEpisodeId}
                onChange={(e) => setImportEpisodeId(e.target.value)}
                className="input-control w-full text-sm"
              >
                <option value="">+ Tạo Tập mới tự động từ đợt nhập này</option>
                {(selectedImportSeries?.episodes ?? []).map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    Tập {ep.episodeNumber}: {ep.title}
                  </option>
                ))}
              </select>
            </div>

            {!importEpisodeId && (
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-[#475569]">
                  Tên Tập mới (tùy chọn)
                </label>
                <input
                  type="text"
                  value={importNewEpisodeTitle}
                  onChange={(e) => setImportNewEpisodeTitle(e.target.value)}
                  placeholder="VD: Google Flow Import — Tập 3"
                  className="input-control w-full text-sm"
                />
              </div>
            )}
          </div>

          {/* Active Importer Mode Panel (8 cols) */}
          <div className="xl:col-span-8">
            {importerTab === 'takeout_zip' && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setZipDragOver(true);
                }}
                onDragLeave={() => setZipDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setZipDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void handleImportTakeoutZipFile(f);
                }}
                className={`flex h-full flex-col justify-between gap-4 rounded-[12px] border-2 border-dashed p-5 transition-colors ${
                  zipDragOver
                    ? 'border-[#FF5A1F] bg-[#FFF7ED]'
                    : 'border-[#CBD5E1] bg-white/85'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[15.5px] font-bold text-[#0F172A]">
                      Tải lên gói nén Google Takeout (.zip)
                    </span>
                    <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                      TỐI ĐA 250 MB
                    </span>
                  </div>
                  <p className="text-[14.5px] leading-relaxed text-[#475569]">
                    Hỗ trợ chuẩn xuất <code className="font-mono font-semibold text-[#0F172A]">Takeout/Google Flow/</code> (kèm <code className="font-mono">projects.json</code>, <code className="font-mono">scenes.json</code>, sidecar metadata &amp; ảnh Bible). Quét bảo mật chống Zip-Slip và Symlink.
                  </p>
                  <div className="rounded-[9px] border border-[#FED7AA] bg-[#FFF7ED]/90 px-3.5 py-2.5 text-[13.5px] text-[#C2410C]">
                    <strong>Gói Takeout lớn hơn 250 MB?</strong> Hãy giải nén trên máy rồi chuyển sang tab{' '}
                    <button
                      type="button"
                      onClick={() => setImporterTab('folder_upload')}
                      className="cursor-pointer font-bold underline hover:text-[#EA580C]"
                    >
                      2. Thư mục clip máy
                    </button>{' '}
                    hoặc{' '}
                    <button
                      type="button"
                      onClick={() => setImporterTab('local_folder')}
                      className="cursor-pointer font-bold underline hover:text-[#EA580C]"
                    >
                      3. Quét thư mục cấp phép
                    </button>
                    .
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="font-mono text-[13px] text-[#64748B]">
                    POST /api/bridge/import/takeout-zip · yauzl streaming guard
                  </span>
                  <label className="btn-primary min-h-[44px] cursor-pointer px-4 py-2.5 text-[14.5px]">
                    <Upload className="h-4 w-4" />
                    <span>{importing ? 'Đang giải nén & FFmpeg...' : 'Chọn tệp Takeout .zip'}</span>
                    <input
                      type="file"
                      accept=".zip,application/zip"
                      disabled={importing}
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleImportTakeoutZipFile(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>
            )}

            {importerTab === 'folder_upload' && (
              <div className="flex h-full flex-col justify-between gap-4 rounded-[12px] border border-[#E2E8F0] bg-white/85 p-5">
                <div className="space-y-2.5">
                  <div className="text-[15.5px] font-bold text-[#0F172A]">
                    Chọn nguyên thư mục clip Google Flow từ máy tính (Multi-File / Folder Picker)
                  </div>
                  <p className="text-[14.5px] leading-relaxed text-[#475569]">
                    Chọn bất kỳ thư mục nào đã tải video Google Flow về máy (<code className="font-mono">.mp4</code>, <code className="font-mono">.webm</code>, <code className="font-mono">.mov</code> + sidecar <code className="font-mono">.json</code>) mà không cần nới lỏng danh sách thư mục server.
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <label className="btn-secondary min-h-[42px] cursor-pointer px-4 py-2 text-[14.5px]">
                      <FolderOpen className="h-4 w-4 text-[#EA580C]" />
                      <span>Chọn Thư mục (webkitdirectory)</span>
                      <input
                        type="file"
                        multiple
                        {...FOLDER_PICKER_ATTRS}
                        disabled={importing}
                        className="hidden"
                        onChange={(e) => {
                          const list = Array.from(e.target.files ?? []);
                          if (list.length > 0) setSelectedClipFiles(list);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <label className="btn-secondary min-h-[42px] cursor-pointer px-4 py-2 text-[14.5px]">
                      <Upload className="h-4 w-4 text-[#0EA5E9]" />
                      <span>Hoặc chọn nhiều file .mp4 / .json</span>
                      <input
                        type="file"
                        multiple
                        accept="video/mp4,video/webm,video/quicktime,image/*,.json"
                        disabled={importing}
                        className="hidden"
                        onChange={(e) => {
                          const list = Array.from(e.target.files ?? []);
                          if (list.length > 0) setSelectedClipFiles(list);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>

                  {selectedClipFiles.length > 0 && (
                    <div className="rounded-[9px] border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-[13.5px] text-[#047857]">
                      <div className="flex items-center justify-between gap-2 font-bold">
                        <span>Đã chọn {selectedClipFiles.length} tệp sẵn sàng nhập</span>
                        <button
                          type="button"
                          onClick={() => setSelectedClipFiles([])}
                          className="cursor-pointer text-[#DC2626] hover:underline"
                        >
                          Xóa danh sách
                        </button>
                      </div>
                      <div className="mt-1 truncate font-mono text-[13px] text-[#065F46]">
                        {selectedClipFiles
                          .slice(0, 4)
                          .map((f) => f.name)
                          .join(', ')}
                        {selectedClipFiles.length > 4 ? ` (+${selectedClipFiles.length - 4} tệp khác)` : ''}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-3">
                  <span className="font-mono text-[13px] text-[#64748B]">
                    POST /api/bridge/import/upload-clips · tối đa 50 clip / đợt
                  </span>
                  <button
                    type="button"
                    disabled={importing || selectedClipFiles.length === 0}
                    onClick={() => void handleImportSelectedClips()}
                    className="btn-primary min-h-[44px] px-4 py-2.5 text-[14.5px]"
                  >
                    <FolderInput className="h-4 w-4" />
                    <span>
                      {importing
                        ? 'Đang tải lên & FFmpeg...'
                        : `Nhập ${selectedClipFiles.length} tệp vào FlowForge`}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {importerTab === 'local_folder' && (
              <div className="flex h-full flex-col justify-between gap-4 rounded-[12px] border border-[#E2E8F0] bg-white/85 p-5">
                <div className="space-y-3">
                  <div className="text-[15.5px] font-bold text-[#0F172A]">
                    Quét thư mục cục bộ đã cấp phép (Zero-Upload — đọc trực tiếp trên đĩa)
                  </div>
                  <p className="text-[14.5px] leading-relaxed text-[#475569]">
                    Bảo mật chống Path Traversal &amp; NTFS Junction: chỉ cho phép quét trong{' '}
                    <code className="font-mono font-semibold text-[#C2410C]">data/flow-inbox</code>,{' '}
                    <code className="font-mono font-semibold text-[#C2410C]">data/imports</code> hoặc thư mục{' '}
                    <code className="font-mono font-semibold text-[#047857]">Downloads</code> đã cấp phép.
                  </p>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13.5px] font-semibold text-[#475569]">Chọn nhanh:</span>
                    {[
                      { label: 'data/flow-inbox', value: inbox?.watchFolderPath ?? 'data/flow-inbox' },
                      { label: 'data/imports', value: 'data/imports' },
                      { label: `Downloads (${allowedDownloadsDir.split(/[\\/]/).pop() || 'Downloads'})`, value: allowedDownloadsDir },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setLocalFolderPath(preset.value)}
                        className={`cursor-pointer rounded-[7px] border px-2.5 py-1 font-mono text-[13px] font-semibold transition-colors ${
                          localFolderPath === preset.value
                            ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#C2410C]'
                            : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#FDBA74] hover:text-[#C2410C]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <div>
                    <label className="mb-1.5 block text-sm font-semibold text-[#0F172A]">
                      Đường dẫn thư mục cục bộ
                    </label>
                    <input
                      type="text"
                      value={localFolderPath}
                      onChange={(e) => setLocalFolderPath(e.target.value)}
                      placeholder="data/flow-inbox hoặc C:\\Users\\...\\Downloads"
                      className="input-control w-full font-mono text-sm"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-3">
                  <span className="font-mono text-[13px] text-[#64748B]">
                    POST /api/bridge/import/folder · realpathSync.native allowlist
                  </span>
                  <button
                    type="button"
                    disabled={importing || !localFolderPath.trim()}
                    onClick={() => void handleImportLocalFolder()}
                    className="btn-primary min-h-[44px] px-4 py-2.5 text-[14.5px]"
                  >
                    <FolderSearch className="h-4 w-4" />
                    <span>{importing ? 'Đang quét & tách frame...' : 'Quét & Nhập bằng FFmpeg'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Import Result Summary & Last-Frame Preview Strip */}
        {importResult && (
          <div className="mt-5 space-y-4 rounded-[12px] border border-[#A7F3D0] bg-[#ECFDF5]/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <CheckCircle2 className="h-5 w-5 text-[#10B981]" />
                <span className="font-display text-base font-bold text-[#0F172A]">
                  Đã nhập thành công {importResult.totalClipsImported} clip vào &ldquo;{importResult.episodeTitle}&rdquo;
                </span>
                {importResult.importedBibleAssetsCount > 0 && (
                  <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                    +{importResult.importedBibleAssetsCount} ảnh Bible
                  </span>
                )}
                {importResult.skippedFiles.length > 0 && (
                  <span className="rounded-[6px] border border-[#E2E8F0] bg-white px-2.5 py-0.5 font-mono text-[13px] font-semibold text-[#475569]">
                    Bỏ qua {importResult.skippedFiles.length} tệp
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigateTo('/channels')}
                  className="btn-secondary min-h-[38px] px-3 py-1.5 text-[13.5px]"
                >
                  Xem Tập (/channels)
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('/cases')}
                  className="btn-primary min-h-[38px] px-3 py-1.5 text-[13.5px]"
                >
                  Tái chế Case C5
                </button>
                <button
                  type="button"
                  onClick={() => setImportResult(null)}
                  className="btn-ghost min-h-[38px] px-2.5 py-1.5 text-[13.5px]"
                >
                  Ẩn
                </button>
              </div>
            </div>

            {importResult.importedClips.length > 0 && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {importResult.importedClips.slice(0, 8).map((clip) => (
                  <div
                    key={clip.takeId}
                    className="overflow-hidden rounded-[10px] border border-[#E2E8F0] bg-white"
                  >
                    {clip.lastFrameUrl ? (
                      <img
                        src={resolveArtifactUrl(clip.lastFrameUrl)}
                        alt={`${clip.shotCode} last frame`}
                        className="h-28 w-full bg-[#0F172A] object-cover"
                      />
                    ) : (
                      <div className="flex h-28 items-center justify-center bg-[#F8FAFC] text-sm text-[#64748B]">
                        {clip.shotCode}
                      </div>
                    )}
                    <div className="p-3">
                      <div className="flex items-center justify-between gap-2 font-mono text-[13px] font-bold">
                        <span className="text-[#C2410C]">{clip.shotCode}</span>
                        <span className="text-[#475569] tabular-nums">
                          {clip.aspectRatio} · {clip.durationSec.toFixed(1)}s
                        </span>
                      </div>
                      <div className="mt-1 truncate text-[13.5px] font-medium text-[#0F172A]">
                        {clip.filename}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-1 font-mono text-[13px] text-[#64748B]">
                        <span>
                          {clip.width}×{clip.height}
                        </span>
                        {clip.promptHydrated && (
                          <span className="font-semibold text-[#047857]">✓ Prompt</span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Main Full-Width Grid: Left 4-col Queue & Watch-Folder | Right 8-col Flow Companion & 5-Axis QA */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left Column: Paused Human Runs Inbox (Persisted in SQLite across restarts) */}
        <section className="glass-card flex flex-col space-y-5 p-6 xl:col-span-4">
          <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                <Clapperboard className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
                  Hàng Đợi paused_human (
                  <span className="font-mono text-[#C2410C] tabular-nums">{queue.length}</span>)
                </h2>
                <p className="mt-0.5 text-[14.5px] text-[#475569]">
                  Lưu bền vững trong SQLite WAL — không mất khi restart server
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadBridgeData()}
              className="btn-secondary min-h-[40px] shrink-0 px-3 py-2"
              title="Làm mới hàng đợi"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {queue.length === 0 ? (
            <div className="rounded-[12px] border border-dashed border-[#CBD5E1] bg-white/75 p-7 text-center">
              <CheckCircle2 className="mx-auto h-9 w-9 text-[#10B981]" />
              <div className="mt-3 font-display text-[1.125rem] font-bold text-[#0F172A]">
                Không có phiên nào đang tạm dừng
              </div>
              <p className="mt-1.5 text-[15px] leading-relaxed text-[#475569]">
                Hãy vào <strong className="font-mono text-[#C2410C]">/studio</strong> và chạy 1 Case (VD: C2 Micro-Drama) để dừng tại Flow Bridge hoặc Human Gate 1/2/3.
              </p>
              <button
                type="button"
                onClick={() => navigateTo('/studio')}
                className="btn-primary mt-4 min-h-[42px] px-4 py-2 text-[15px]"
              >
                Mở Flow Studio
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {queue.map((item) => {
                const key = `${item.runId}:${item.nodeId}`;
                const active = activeItem && `${activeItem.runId}:${activeItem.nodeId}` === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSelectedRunKey(key)}
                    className={`w-full rounded-[12px] border p-4 text-left transition-all ${
                      active
                        ? 'border-[#FF5A1F] bg-[#FFF7ED]/95 shadow-[inset_3px_0_0_#FF5A1F] ring-1 ring-[#FF5A1F]/20'
                        : 'border-[#E2E8F0] bg-white/80 hover:border-[#FDBA74] hover:bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                        {item.caseId} · {item.nodeType === 'flow_bridge_handoff' ? 'GOOGLE FLOW' : 'HUMAN GATE'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {item.n8nWaiting && (
                          <span className="inline-flex items-center gap-1 rounded-[5px] border border-[#BAE6FD] bg-[#F0F9FF] px-2 py-0.5 font-mono text-[13px] font-bold text-[#0369A1]">
                            <Webhook className="h-3.5 w-3.5" />
                            n8n Wait
                          </span>
                        )}
                        <span className="font-mono text-[13px] text-[#475569] tabular-nums">
                          {item.runId.slice(0, 8)}
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 truncate font-display text-[1.0625rem] font-bold text-[#0F172A]">
                      {item.workflowName}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[14px] text-[#475569]">
                      <span className="truncate">{item.episodeTitle ?? `Node: ${item.nodeId}`}</span>
                      <span>·</span>
                      <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                        {item.shots.length} shots
                      </span>
                      {item.flowMode && (
                        <span className="rounded-[5px] border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[13px] font-semibold text-[#C2410C]">
                          {FLOW_MODE_LABELS[item.flowMode] ?? item.flowMode}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Watch-Folder Status Panel */}
          <div className="mt-auto rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4 text-[14.5px]">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-bold text-[#0F172A]">
                <FolderSearch className="h-5 w-5 text-[#EA580C]" />
                Watch-Folder Cục Bộ
              </span>
              <span className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#047857]">
                {inbox?.watching ? 'ACTIVE · 750ms' : 'READY'}
              </span>
            </div>
            <div className="mt-2 truncate font-mono text-sm font-semibold text-[#C2410C]">
              {inbox?.watchFolderPath ?? 'data/flow-inbox/'}
            </div>
            <div className="mt-1.5 text-[14px] text-[#475569]">
              Bỏ qua tệp tải dở:{' '}
              <span className="font-mono text-[13.5px] font-medium text-[#0F172A]">
                {(inbox?.ignoredExtensions ?? ['.crdownload', '.part', '.tmp']).join(', ')}
              </span>
            </div>
            {inbox && inbox.recentFiles.length > 0 && (
              <div className="mt-3 divide-y divide-[#E2E8F0] border-t border-[#E2E8F0] pt-2">
                {inbox.recentFiles.slice(0, 4).map((f) => (
                  <div
                    key={f.name}
                    className="flex items-center justify-between py-1.5 font-mono text-[13.5px] text-[#0F172A] tabular-nums"
                  >
                    <span className="truncate">{f.name}</span>
                    <span className="shrink-0 font-semibold text-[#475569]">
                      {Math.round(f.sizeBytes / 1024)} KB
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Flow Companion Panel + Take Ingest + Last Frame + Honest 5-Axis Auditor */}
        <div className="space-y-6 xl:col-span-8">
          {activeItem ? (
            <>
              {/* Flow Companion Pack & Shotlist */}
              <section className="glass-card space-y-5 p-6">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-1 font-mono text-sm font-bold text-[#C2410C]">
                        PAUSED · {activeItem.nodeId}
                      </span>
                      <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
                        {activeItem.workflowName}
                      </h2>
                    </div>
                    <p className="mt-1.5 text-[15px] leading-relaxed text-[#475569]">
                      An toàn ToS 100%: Không auto-click DOM hay móc cookie Google Flow — tải Pack, dán Prompt hoặc tạo clip mẫu FFmpeg local.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void handleDownloadPack()}
                      className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
                    >
                      <Download className="h-4 w-4" />
                      <span>Tải FlowProductionPack.zip</span>
                    </button>
                    <a
                      href="https://flow.google/"
                      target="_blank"
                      rel="noreferrer"
                      className="btn-secondary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
                    >
                      <span>Mở Google Flow</span>
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>
                </div>

                {/* Per-Shot Selector & 1-Click Copy Prompt */}
                {activeItem.shots.length > 0 && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap gap-2">
                      {activeItem.shots.map((shot) => {
                        const sel = shot.id === activeShot?.id;
                        return (
                          <button
                            key={shot.id}
                            type="button"
                            onClick={() => setSelectedShotId(shot.id)}
                            className={`min-h-[40px] rounded-[8px] border px-3.5 py-2 font-mono text-sm font-bold tabular-nums transition-colors ${
                              sel
                                ? 'border-[#EA580C] bg-[#FF5A1F] text-white shadow-sm'
                                : 'border-[#E2E8F0] bg-white/85 text-[#0F172A] hover:border-[#FDBA74] hover:bg-[#FFF7ED] hover:text-[#C2410C]'
                            }`}
                          >
                            {shot.shotCode} ({shot.takes.length} take)
                          </button>
                        );
                      })}
                    </div>

                    {activeShot && (
                      <div className="rounded-[12px] border border-[#E2E8F0] bg-white/90 p-5">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[13.5px] tabular-nums">
                            <span className="text-base font-bold text-[#C2410C]">{activeShot.shotCode}</span>
                            <span className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 font-semibold text-[#0F172A]">
                              {activeShot.modelId}
                            </span>
                            <span className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 font-semibold text-[#0F172A]">
                              {activeShot.aspectRatio} · {activeShot.resolution} · {activeShot.durationSec}s
                            </span>
                            <span className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-[#475569]">
                              cam: {activeShot.cameraMovement}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText(activeShot.promptDna.compiledPrompt);
                              setCopiedShotId(activeShot.id);
                              pushToast({ tone: 'success', title: `Đã copy Prompt của ${activeShot.shotCode}` });
                              window.setTimeout(() => setCopiedShotId(null), 1600);
                            }}
                            className="btn-primary min-h-[40px] shrink-0 whitespace-nowrap px-3.5 py-2 text-[14px]"
                          >
                            {copiedShotId === activeShot.id ? (
                              <Check className="h-4 w-4" />
                            ) : (
                              <Copy className="h-4 w-4" />
                            )}
                            <span>{copiedShotId === activeShot.id ? 'Đã Copy' : '1-Click Copy Prompt'}</span>
                          </button>
                        </div>

                        <p className="mt-3.5 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 font-mono text-[14px] leading-relaxed text-[#0F172A]">
                          {activeShot.promptDna.compiledPrompt}
                        </p>

                        {/* Ingredient Reference Checklist */}
                        <div className="mt-3 flex flex-wrap items-center gap-2 text-[14px]">
                          <span className="font-semibold text-[#475569]">Ingredients đính kèm:</span>
                          {activeShot.referenceAssetIds.length === 0 ? (
                            <span className="text-[#475569]">Không có ảnh ref</span>
                          ) : (
                            activeShot.referenceAssetIds.map((refId) => (
                              <span
                                key={refId}
                                className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]"
                              >
                                ✓ {refId}
                              </span>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Take Ingest Zone: Local FFmpeg Sample Clip + Manual MP4 Drag-Drop */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) void handleUploadTakeFile(file);
                  }}
                  className={`flex flex-wrap items-center justify-between gap-4 rounded-[12px] border-2 border-dashed p-5 transition-colors ${
                    dragOver
                      ? 'border-[#FF5A1F] bg-[#FFF7ED]'
                      : 'border-[#CBD5E1] bg-white/85'
                  }`}
                >
                  <div>
                    <div className="text-[15.5px] font-bold text-[#0F172A]">
                      Nạp Take Video (Kéo-thả MP4 tải từ Google Flow hoặc tạo clip mẫu FFmpeg local)
                    </div>
                    <p className="mt-1 text-[14.5px] leading-relaxed text-[#475569]">
                      Ngay khi nhận MP4, server tự chạy{' '}
                      <code className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-1.5 py-0.5 font-mono text-[13.5px] font-semibold text-[#C2410C]">
                        ffprobe
                      </code>{' '}
                      &amp; trích{' '}
                      <code className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-1.5 py-0.5 font-mono text-[13.5px] font-semibold text-[#047857]">
                        last_frame.png
                      </code>{' '}
                      để khóa Match-Cut cho shot kế tiếp.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={generatingSample}
                      onClick={() => void handleGenerateSampleTake()}
                      className="btn-primary min-h-[44px] shrink-0 whitespace-nowrap px-4 py-2.5 text-[14.5px]"
                    >
                      <Play className="h-4 w-4 fill-current" />
                      <span>
                        {generatingSample
                          ? 'FFmpeg đang render...'
                          : 'Tạo clip mẫu bằng FFmpeg local'}
                      </span>
                    </button>
                    <label className="btn-secondary min-h-[44px] shrink-0 cursor-pointer whitespace-nowrap px-4 py-2.5 text-[14.5px]">
                      <Upload className="h-4 w-4" />
                      <span>{uploadingTake ? 'Đang tải lên...' : 'Chọn file MP4'}</span>
                      <input
                        type="file"
                        accept="video/mp4,video/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleUploadTakeFile(file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                </div>
              </section>

              {/* Preview + Honest Continuity Drift Auditor + Approve/Resume / Re-roll */}
              <section className="glass-card space-y-5 p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
                  <div className="flex items-center gap-2.5">
                    <Sliders className="h-5 w-5 text-[#EA580C]" />
                    <h3 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A]">
                      Kiểm Định Liên Tục 5 Trục Trung Thực &amp; Quyết Định Đạo Diễn
                    </h3>
                  </div>
                  <span
                    className={`rounded-[6px] border px-3 py-1 font-mono text-[13px] font-bold ${
                      health?.tracks.geminiApiConfigured
                        ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                        : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                    }`}
                  >
                    {health?.tracks.geminiApiConfigured
                      ? 'LIVE · GEMINI VISION'
                      : 'DRY-RUN · FFPROBE THẬT + ĐẠO DIỄN TỰ CHẤM'}
                  </span>
                </div>

                {/* Real Take Video + Real last_frame.png + ffprobe metadata */}
                {latestTake ? (
                  <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                    <div className="space-y-3 rounded-[12px] border border-[#E2E8F0] bg-white/90 p-4">
                      <div className="flex items-center justify-between text-[14.5px]">
                        <span className="flex items-center gap-2 font-bold text-[#0F172A]">
                          <Film className="h-4 w-4 text-[#EA580C]" />
                          Take #{latestTake.takeNumber} ({latestTake.status})
                        </span>
                        <span className="font-mono text-sm font-semibold text-[#475569] tabular-nums">
                          {latestTake.resolution} · {latestTake.durationSec}s
                        </span>
                      </div>
                      <video
                        key={latestTake.filePath}
                        src={resolveArtifactUrl(latestTake.filePath)}
                        controls
                        className="h-56 w-full rounded-[12px] border border-[#E2E8F0] bg-[#0F172A] object-contain"
                      />
                      {/* 1-Click Undo Ingest & Optional Reassign Shot */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3">
                        <button
                          type="button"
                          disabled={undoingTake}
                          onClick={() => void handleUndoIngest()}
                          className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-1.5 text-[13.5px] font-semibold text-[#C2410C] transition-colors hover:border-[#FF5A1F] hover:bg-[#FFEDD5] disabled:opacity-50"
                        >
                          <Undo2 className="h-4 w-4" />
                          <span>{undoingTake ? 'Đang hoàn tác...' : 'Hoàn tác (Undo Ingest)'}</span>
                        </button>
                        {activeItem.shots.length > 1 && (
                          <div className="flex items-center gap-1.5">
                            <select
                              value={reassignTargetShotId}
                              onChange={(e) => setReassignTargetShotId(e.target.value)}
                              aria-label="Chọn shot đích để chuyển take"
                              className="input-control min-h-[38px] px-2.5 py-1 font-mono text-[13px]"
                            >
                              <option value="">Chuyển sang shot...</option>
                              {activeItem.shots
                                .filter((s) => s.id !== activeShot?.id)
                                .map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.shotCode}
                                  </option>
                                ))}
                            </select>
                            <button
                              type="button"
                              disabled={!reassignTargetShotId || reassigningTake}
                              onClick={() => void handleReassignTake()}
                              className="btn-secondary min-h-[38px] px-2.5 py-1 text-[13px]"
                              title="Chuyển Take này sang Shot khác"
                            >
                              <ArrowRightLeft className="h-4 w-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="space-y-3 rounded-[12px] border border-[#E2E8F0] bg-white/90 p-4">
                      <div className="flex items-center justify-between text-[14.5px]">
                        <span className="flex items-center gap-2 font-bold text-[#047857]">
                          <ImageIcon className="h-4 w-4" />
                          last_frame.png (FFmpeg trích thật)
                        </span>
                        <span className="font-mono text-sm font-semibold text-[#475569]">Match-Cut Anchor</span>
                      </div>
                      {latestTake.lastFramePath ? (
                        <div className="overflow-hidden rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC]">
                          <img
                            src={resolveArtifactUrl(latestTake.lastFramePath)}
                            alt="Last Frame extracted by FFmpeg"
                            className="h-56 w-full object-contain"
                          />
                        </div>
                      ) : (
                        <div className="flex h-56 items-center justify-center rounded-[12px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] text-[15px] text-[#475569]">
                          Chưa có last_frame.png
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/95 p-4 text-[15px] leading-relaxed text-[#C2410C]">
                    Chưa có Take video nào cho shot này. Bấm <strong>&ldquo;Tạo clip mẫu bằng FFmpeg local&rdquo;</strong> ở trên (hoặc upload MP4) để sinh video &amp;{' '}
                    <code className="rounded-[6px] border border-[#FED7AA] bg-white px-1.5 py-0.5 font-mono text-[13.5px] font-semibold text-[#C2410C]">
                      last_frame.png
                    </code>{' '}
                    thật, hoặc duyệt thẳng Gate nếu đây là Human Gate 1/3.
                  </div>
                )}

                {/* Honest Notice + ffprobe real metrics */}
                <div className="rounded-[12px] border border-[#BAE6FD] bg-[#F0F9FF]/85 p-4">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#EA580C]" />
                    <div className="text-[14.5px] leading-relaxed text-[#475569]">
                      <strong className="text-[#0F172A]">Cam kết trung thực kỹ thuật:</strong> Ở chế độ Dry-Run (khi chưa nhập{' '}
                      <code className="rounded-[6px] border border-[#FED7AA] bg-white px-1.5 py-0.5 font-mono text-[13.5px] font-semibold text-[#C2410C]">
                        GEMINI_API_KEY
                      </code>
                      ), hệ thống tuyệt đối <strong className="text-[#0F172A]">không tự bịa điểm Vision AI giả</strong>. Thay vào đó, server đọc thông số kỹ thuật thật qua{' '}
                      <code className="rounded-[6px] border border-[#FED7AA] bg-white px-1.5 py-0.5 font-mono text-[13.5px] font-semibold text-[#C2410C]">
                        ffprobe
                      </code>{' '}
                      và để Đạo diễn tự kéo 5 thanh trượt dưới đây (khi bật Live Key sẽ gọi Gemini Vision chấm 5 trục).
                    </div>
                  </div>

                  {latestTake?.auditReport?.ffprobeMetrics && (
                    <div className="mt-4 grid grid-cols-2 gap-3 border-t border-[#BAE6FD] pt-4 font-mono tabular-nums sm:grid-cols-5">
                      <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
                        <span className="block text-[13px] font-semibold text-[#475569]">ĐỘ PHÂN GIẢI</span>
                        <span className="mt-1 block text-[15px] font-bold text-[#047857]">
                          {latestTake.auditReport.ffprobeMetrics.width}×{latestTake.auditReport.ffprobeMetrics.height}
                        </span>
                      </div>
                      <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
                        <span className="block text-[13px] font-semibold text-[#475569]">THỜI LƯỢNG</span>
                        <span className="mt-1 block text-[15px] font-bold text-[#0369A1]">
                          {latestTake.auditReport.ffprobeMetrics.durationSec.toFixed(2)}s
                        </span>
                      </div>
                      <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
                        <span className="block text-[13px] font-semibold text-[#475569]">FPS / CODEC</span>
                        <span className="mt-1 block text-[15px] font-bold text-[#0F172A]">
                          {latestTake.auditReport.ffprobeMetrics.fps.toFixed(1)} · {latestTake.auditReport.ffprobeMetrics.codec}
                        </span>
                      </div>
                      <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
                        <span className="block text-[13px] font-semibold text-[#475569]">AUDIO TRACK</span>
                        <span
                          className={`mt-1 block text-[15px] font-bold ${
                            latestTake.auditReport.ffprobeMetrics.hasAudio
                              ? 'text-[#047857]'
                              : 'text-[#C2410C]'
                          }`}
                        >
                          {latestTake.auditReport.ffprobeMetrics.hasAudio ? 'Có âm thanh' : 'Im lặng'}
                        </span>
                      </div>
                      <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
                        <span className="block text-[13px] font-semibold text-[#475569]">DUNG LƯỢNG</span>
                        <span className="mt-1 block text-[15px] font-bold text-[#0F172A]">
                          {(latestTake.auditReport.ffprobeMetrics.fileSizeBytes / 1024).toFixed(1)} KB
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* 5-Axis Director Rubric Sliders */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {AXIS_DEFINITIONS.map((axis) => (
                    <div
                      key={axis.key}
                      className="rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4"
                    >
                      <div className="flex items-center justify-between text-[15px]">
                        <span className="font-bold text-[#0F172A]">{axis.label}</span>
                        <span className="font-mono text-base font-bold text-[#C2410C] tabular-nums">
                          {manualScores[axis.key].toFixed(1)} / 10
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={10}
                        step={0.5}
                        value={manualScores[axis.key]}
                        onChange={(e) =>
                          setManualScores((prev) => ({ ...prev, [axis.key]: Number(e.target.value) }))
                        }
                        className="range-orange mt-3 w-full"
                      />
                      <div className="mt-1.5 text-[14px] text-[#475569]">{axis.hint}</div>
                    </div>
                  ))}
                  <div className="flex flex-col justify-between rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4">
                    <div>
                      <label className="block text-[15px] font-bold text-[#0F172A]">
                        Ghi chú Đạo diễn / Yêu cầu sửa Drift
                      </label>
                      <textarea
                        rows={2}
                        value={directorNotes}
                        onChange={(e) => setDirectorNotes(e.target.value)}
                        placeholder="VD: Khớp ánh sáng neon tốt, duyệt ghép Master..."
                        className="input-control mt-2 w-full px-3.5 py-2.5 text-[15px]"
                      />
                    </div>
                    {latestTake && (
                      <button
                        type="button"
                        disabled={auditingTake}
                        onClick={() => void handleRunAudit()}
                        className="btn-secondary mt-3 min-h-[42px] w-full text-[14.5px]"
                      >
                        <ShieldCheck className="h-4 w-4" />
                        <span>
                          {auditingTake
                            ? 'Đang kiểm định...'
                            : health?.tracks.geminiApiConfigured
                              ? 'Chạy Gemini Vision 5-Axis Audit'
                              : 'Lưu Chấm 5 Trục + Đo ffprobe'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Director Checklist & Final Approve / Re-roll Actions */}
                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#E2E8F0] pt-5">
                  <div className="flex flex-wrap gap-4 text-[15px] text-[#0F172A]">
                    {[
                      { id: 'ffprobe_verified', label: 'Đạt thông số kỹ thuật' },
                      { id: 'continuity_checked', label: 'Khớp Visual Bible' },
                      { id: 'vn_watermark_reviewed', label: 'Đã rà soát Watermark VN' },
                    ].map((chk) => (
                      <label key={chk.id} className="flex cursor-pointer items-center gap-2 font-semibold">
                        <input
                          type="checkbox"
                          checked={checkedChecklist.includes(chk.id)}
                          onChange={() => toggleCheck(chk.id)}
                          className="h-[18px] w-[18px] rounded-[4px] accent-[#FF5A1F]"
                        />
                        <span>{chk.label}</span>
                      </label>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {latestTake && (
                      <button
                        type="button"
                        disabled={rerolling}
                        onClick={() => void handleTriggerReroll()}
                        className="inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-[15px] font-semibold text-[#B91C1C] transition-colors hover:bg-[#FEE2E2] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <RotateCcw className="h-4 w-4" />
                        <span>
                          {rerolling
                            ? 'Đang tạo Re-roll...'
                            : `Trigger Re-roll (v${latestTake.takeNumber + 1})`}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={resuming}
                      onClick={() => void handleApproveAndResume()}
                      className="btn-primary min-h-[44px] shrink-0 whitespace-nowrap px-5 py-2.5 text-[15px]"
                    >
                      <CheckCircle2 className="h-5 w-5" />
                      <span>{resuming ? 'Đang nối tiếp DAG...' : 'Approve & Resume DAG'}</span>
                    </button>
                  </div>
                </div>
              </section>
            </>
          ) : (
            <div className="glass-card p-10 text-center text-[15px] text-[#475569]">
              Chọn một mục đang chờ duyệt ở cột trái để thao tác Flow Companion Bridge &amp; Kiểm định 5 trục.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
