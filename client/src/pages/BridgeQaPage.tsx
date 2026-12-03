import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clapperboard,
  Copy,
  Download,
  ExternalLink,
  Film,
  FolderSearch,
  Image as ImageIcon,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Upload,
} from 'lucide-react';
import type { BridgeQueueItem, RenderTake } from '@shared/index';
import { api, resolveArtifactUrl, type BridgeInboxStatus } from '@/lib/api';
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

export function BridgeQaPage(): React.ReactElement {
  const route = useRoute();
  const refreshBridgeQueue = useStudioStore((s) => s.refreshBridgeQueue);
  const health = useStudioStore((s) => s.health);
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
  const [dragOver, setDragOver] = useState(false);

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

  const toggleCheck = (key: string): void => {
    setCheckedChecklist((prev) =>
      prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key],
    );
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-5">
      {/* Top Row: Queue + Watch-Folder Diagnostics */}
      <div className="grid gap-5 xl:grid-cols-12">
        {/* Left Column: Paused Human Runs Inbox (Persisted in SQLite across restarts) */}
        <section className="studio-panel flex flex-col space-y-3.5 rounded-xl p-4 xl:col-span-4">
          <div className="flex items-center justify-between border-b border-[#1E2636] pb-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Clapperboard className="h-4 w-4 text-amber-400" />
                <span>Hàng Đợi paused_human ({queue.length})</span>
              </h2>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Lưu bền vững trong SQLite WAL — không mất khi restart server
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadBridgeData()}
              className="rounded-lg border border-[#253045] bg-[#131926] p-1.5 text-slate-300 hover:text-white"
              title="Làm mới hàng đợi"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {queue.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#243045] p-6 text-center text-xs text-slate-400">
              <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-400" />
              <div className="mt-2 font-medium text-slate-200">
                Không có phiên nào đang tạm dừng
              </div>
              <p className="mt-1 text-[11px] text-slate-400">
                Hãy vào <strong className="text-cyan-300">/studio</strong> và chạy 1 Case (VD: C2 Micro-Drama) để dừng tại Flow Bridge hoặc Human Gate 1/2/3.
              </p>
              <button
                type="button"
                onClick={() => navigateTo('/studio')}
                className="mt-3 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
              >
                Mở Flow Studio
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {queue.map((item) => {
                const key = `${item.runId}:${item.nodeId}`;
                const active = activeItem && `${activeItem.runId}:${activeItem.nodeId}` === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSelectedRunKey(key)}
                    className={`w-full rounded-xl border p-3 text-left transition-colors ${
                      active
                        ? 'border-amber-500/60 bg-amber-500/12'
                        : 'border-[#212A3C] bg-[#101520] hover:border-[#32405C]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                        {item.caseId} · {item.nodeType === 'flow_bridge_handoff' ? 'FLOW BRIDGE' : 'HUMAN GATE'}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {item.runId.slice(0, 8)}
                      </span>
                    </div>
                    <div className="mt-1.5 truncate text-xs font-semibold text-slate-100">
                      {item.workflowName}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-400">
                      {item.episodeTitle ?? `Node: ${item.nodeId}`} · {item.shots.length} shots
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Watch-Folder Status Panel */}
          <div className="mt-auto rounded-xl border border-[#1E2738] bg-[#0A0E16] p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                <FolderSearch className="h-3.5 w-3.5 text-cyan-400" />
                Watch-Folder Cục Bộ
              </span>
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-emerald-300">
                {inbox?.watching ? 'ACTIVE · 750ms' : 'READY'}
              </span>
            </div>
            <div className="mt-1.5 truncate font-mono text-[10px] text-cyan-300">
              {inbox?.watchFolderPath ?? 'data/flow-inbox/'}
            </div>
            <div className="mt-1 text-[10px] text-slate-500">
              Bỏ qua tệp tải dở: {(inbox?.ignoredExtensions ?? ['.crdownload', '.part', '.tmp']).join(', ')}
            </div>
            {inbox && inbox.recentFiles.length > 0 && (
              <div className="mt-2 space-y-1 border-t border-[#1C2434] pt-2">
                {inbox.recentFiles.slice(0, 4).map((f) => (
                  <div key={f.name} className="flex items-center justify-between font-mono text-[10px] text-slate-300">
                    <span className="truncate">{f.name}</span>
                    <span className="shrink-0 text-slate-500">{Math.round(f.sizeBytes / 1024)} KB</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Flow Companion Panel + Take Ingest + Last Frame + Honest 5-Axis Auditor */}
        <div className="space-y-5 xl:col-span-8">
          {activeItem ? (
            <>
              {/* Flow Companion Pack & Shotlist */}
              <section className="studio-panel space-y-4 rounded-xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2636] pb-3.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-amber-500/20 px-2 py-0.5 font-mono text-xs font-bold text-amber-300">
                        PAUSED · {activeItem.nodeId}
                      </span>
                      <h2 className="text-sm font-semibold text-slate-100">
                        {activeItem.workflowName}
                      </h2>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      An toàn ToS 100%: Không auto-click DOM hay móc cookie Google Flow — tải Pack, dán Prompt hoặc tạo clip mẫu FFmpeg local.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleDownloadPack()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/12 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/20"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Tải FlowProductionPack.zip</span>
                    </button>
                    <a
                      href="https://flow.google.com"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/12 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/20"
                    >
                      <span>Mở Google Flow</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>

                {/* Per-Shot Selector & 1-Click Copy Prompt */}
                {activeItem.shots.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-1.5">
                      {activeItem.shots.map((shot) => {
                        const sel = shot.id === activeShot?.id;
                        return (
                          <button
                            key={shot.id}
                            type="button"
                            onClick={() => setSelectedShotId(shot.id)}
                            className={`rounded-lg border px-2.5 py-1.5 font-mono text-[11px] transition-colors ${
                              sel
                                ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-100'
                                : 'border-[#222C3F] bg-[#0B0F17] text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {shot.shotCode} ({shot.takes.length} take)
                          </button>
                        );
                      })}
                    </div>

                    {activeShot && (
                      <div className="rounded-xl border border-[#222C3F] bg-[#0B0F17] p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                            <span className="font-bold text-cyan-300">{activeShot.shotCode}</span>
                            <span className="rounded bg-[#171F2E] px-1.5 py-0.5 text-slate-300">
                              {activeShot.modelId}
                            </span>
                            <span className="rounded bg-[#171F2E] px-1.5 py-0.5 text-slate-300">
                              {activeShot.aspectRatio} · {activeShot.resolution} · {activeShot.durationSec}s
                            </span>
                            <span className="rounded bg-[#171F2E] px-1.5 py-0.5 text-slate-300">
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
                            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-cyan-400"
                          >
                            {copiedShotId === activeShot.id ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>{copiedShotId === activeShot.id ? 'Đã Copy' : '1-Click Copy Prompt'}</span>
                          </button>
                        </div>

                        <p className="mt-2.5 rounded-lg border border-[#1E2636] bg-[#07090F] p-2.5 font-mono text-[11px] leading-relaxed text-slate-200">
                          {activeShot.promptDna.compiledPrompt}
                        </p>

                        {/* Ingredient Reference Checklist */}
                        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px]">
                          <span className="text-slate-400">Ingredients đính kèm:</span>
                          {activeShot.referenceAssetIds.length === 0 ? (
                            <span className="text-slate-500">Không có ảnh ref</span>
                          ) : (
                            activeShot.referenceAssetIds.map((refId) => (
                              <span
                                key={refId}
                                className="rounded border border-violet-500/35 bg-violet-500/12 px-2 py-0.5 font-mono text-[10px] text-violet-200"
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
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-dashed p-4 transition-colors ${
                    dragOver
                      ? 'border-cyan-400 bg-cyan-500/12'
                      : 'border-[#27334A] bg-[#0A0E16]'
                  }`}
                >
                  <div className="text-xs">
                    <div className="font-semibold text-slate-100">
                      Nạp Take Video (Kéo-thả MP4 tải từ Google Flow hoặc tạo clip mẫu FFmpeg local)
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Ngay khi nhận MP4, server tự chạy <code className="font-mono text-cyan-300">ffprobe</code> &amp; trích{' '}
                      <code className="font-mono text-emerald-300">last_frame.png</code> để khóa Match-Cut cho shot kế tiếp.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={generatingSample}
                      onClick={() => void handleGenerateSampleTake()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      <span>
                        {generatingSample
                          ? 'FFmpeg đang render...'
                          : 'Tạo clip mẫu bằng FFmpeg local'}
                      </span>
                    </button>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#2C3952] bg-[#141B29] px-3 py-2 text-xs font-medium text-slate-200 hover:border-cyan-500/45">
                      <Upload className="h-3.5 w-3.5 text-cyan-400" />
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
              <section className="studio-panel space-y-4 rounded-xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2636] pb-3">
                  <div className="flex items-center gap-2">
                    <Sliders className="h-4 w-4 text-cyan-400" />
                    <h3 className="text-sm font-semibold text-slate-100">
                      Kiểm Định Liên Tục 5 Trục Trung Thực &amp; Quyết Định Đạo Diễn
                    </h3>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                      health?.tracks.geminiApiConfigured
                        ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border border-amber-500/40 bg-amber-500/15 text-amber-200'
                    }`}
                  >
                    {health?.tracks.geminiApiConfigured
                      ? 'LIVE · GEMINI VISION'
                      : 'DRY-RUN · FFPROBE THẬT + ĐẠO DIỄN TỰ CHẤM'}
                  </span>
                </div>

                {/* Real Take Video + Real last_frame.png + ffprobe metadata */}
                {latestTake ? (
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-2 rounded-xl border border-[#222C3F] bg-[#090C12] p-3">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                          <Film className="h-3.5 w-3.5 text-cyan-400" />
                          Take #{latestTake.takeNumber} ({latestTake.status})
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {latestTake.resolution} · {latestTake.durationSec}s
                        </span>
                      </div>
                      <video
                        key={latestTake.filePath}
                        src={resolveArtifactUrl(latestTake.filePath)}
                        controls
                        className="h-44 w-full rounded-lg bg-black object-contain"
                      />
                    </div>

                    <div className="space-y-2 rounded-xl border border-[#222C3F] bg-[#090C12] p-3">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="flex items-center gap-1.5 font-semibold text-emerald-300">
                          <ImageIcon className="h-3.5 w-3.5" />
                          last_frame.png (FFmpeg trích thật)
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">Match-Cut Anchor</span>
                      </div>
                      {latestTake.lastFramePath ? (
                        <img
                          src={resolveArtifactUrl(latestTake.lastFramePath)}
                          alt="Last Frame extracted by FFmpeg"
                          className="h-44 w-full rounded-lg bg-black object-contain"
                        />
                      ) : (
                        <div className="flex h-44 items-center justify-center rounded-lg border border-dashed border-[#243045] text-[11px] text-slate-500">
                          Chưa có last_frame.png
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/6 p-3.5 text-xs text-amber-200">
                    Chưa có Take video nào cho shot này. Bấm <strong>&ldquo;Tạo clip mẫu bằng FFmpeg local&rdquo;</strong> ở trên (hoặc upload MP4) để sinh video &amp; <code className="font-mono">last_frame.png</code> thật, hoặc duyệt thẳng Gate nếu đây là Human Gate 1/3.
                  </div>
                )}

                {/* Honest Notice + ffprobe real metrics */}
                <div className="rounded-xl border border-cyan-500/25 bg-[#0C121D] p-3.5 text-xs">
                  <div className="flex items-start gap-2 text-cyan-100">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <div className="text-[11px] leading-relaxed">
                      <strong>Cam kết trung thực kỹ thuật:</strong> Ở chế độ Dry-Run (khi chưa nhập{' '}
                      <code className="font-mono">GEMINI_API_KEY</code>), hệ thống tuyệt đối{' '}
                      <strong>không tự bịa điểm Vision AI giả</strong>. Thay vào đó, server đọc thông số kỹ thuật thật qua{' '}
                      <code className="font-mono">ffprobe</code> và để Đạo diễn tự kéo 5 thanh trượt dưới đây (khi bật Live Key sẽ gọi Gemini Vision chấm 5 trục).
                    </div>
                  </div>

                  {latestTake?.auditReport?.ffprobeMetrics && (
                    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[#1E2A3D] pt-2.5 font-mono text-[11px] sm:grid-cols-5 tabular-nums">
                      <div>
                        <span className="block text-[9px] text-slate-500">ĐỘ PHÂN GIẢI</span>
                        <span className="text-emerald-300">
                          {latestTake.auditReport.ffprobeMetrics.width}×{latestTake.auditReport.ffprobeMetrics.height}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[9px] text-slate-500">THỜI LƯỢNG</span>
                        <span className="text-cyan-300">
                          {latestTake.auditReport.ffprobeMetrics.durationSec.toFixed(2)}s
                        </span>
                      </div>
                      <div>
                        <span className="block text-[9px] text-slate-500">FPS / CODEC</span>
                        <span className="text-slate-200">
                          {latestTake.auditReport.ffprobeMetrics.fps.toFixed(1)} · {latestTake.auditReport.ffprobeMetrics.codec}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[9px] text-slate-500">AUDIO TRACK</span>
                        <span className={latestTake.auditReport.ffprobeMetrics.hasAudio ? 'text-emerald-300' : 'text-amber-300'}>
                          {latestTake.auditReport.ffprobeMetrics.hasAudio ? 'Có âm thanh' : 'Im lặng'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[9px] text-slate-500">DUNG LƯỢNG</span>
                        <span className="text-slate-200">
                          {(latestTake.auditReport.ffprobeMetrics.fileSizeBytes / 1024).toFixed(1)} KB
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* 5-Axis Director Rubric Sliders */}
                <div className="grid gap-3 sm:grid-cols-2">
                  {AXIS_DEFINITIONS.map((axis) => (
                    <div key={axis.key} className="studio-well rounded-lg p-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-200">{axis.label}</span>
                        <span className="font-mono font-bold text-cyan-300 tabular-nums">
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
                        className="mt-1.5 w-full accent-cyan-400"
                      />
                      <div className="mt-0.5 text-[10px] text-slate-500">{axis.hint}</div>
                    </div>
                  ))}
                  <div className="studio-well flex flex-col justify-between rounded-lg p-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-200">
                        Ghi chú Đạo diễn / Yêu cầu sửa Drift
                      </label>
                      <textarea
                        rows={2}
                        value={directorNotes}
                        onChange={(e) => setDirectorNotes(e.target.value)}
                        placeholder="VD: Khớp ánh sáng neon tốt, duyệt ghép Master..."
                        className="mt-1.5 w-full rounded border border-[#243045] bg-[#0D111A] p-2 text-xs text-slate-100"
                      />
                    </div>
                    {latestTake && (
                      <button
                        type="button"
                        disabled={auditingTake}
                        onClick={() => void handleRunAudit()}
                        className="mt-2 inline-flex items-center justify-center gap-1.5 rounded-lg border border-cyan-500/45 bg-cyan-500/12 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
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
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E2636] pt-3.5">
                  <div className="flex flex-wrap gap-3 text-[11px] text-slate-300">
                    {[
                      { id: 'ffprobe_verified', label: 'Đạt thông số kỹ thuật' },
                      { id: 'continuity_checked', label: 'Khớp Visual Bible' },
                      { id: 'vn_watermark_reviewed', label: 'Đã rà soát Watermark VN' },
                    ].map((chk) => (
                      <label key={chk.id} className="flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={checkedChecklist.includes(chk.id)}
                          onChange={() => toggleCheck(chk.id)}
                          className="accent-emerald-400"
                        />
                        <span>{chk.label}</span>
                      </label>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {latestTake && (
                      <button
                        type="button"
                        disabled={rerolling}
                        onClick={() => void handleTriggerReroll()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/12 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>{rerolling ? 'Đang tạo Re-roll...' : `Trigger Re-roll (v${latestTake.takeNumber + 1})`}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={resuming}
                      onClick={() => void handleApproveAndResume()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>{resuming ? 'Đang nối tiếp DAG...' : 'Approve & Resume DAG'}</span>
                    </button>
                  </div>
                </div>
              </section>
            </>
          ) : (
            <div className="studio-panel rounded-xl p-10 text-center text-xs text-slate-400">
              Chọn một mục đang chờ duyệt ở cột trái để thao tác Flow Companion Bridge &amp; Kiểm định 5 trục.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
