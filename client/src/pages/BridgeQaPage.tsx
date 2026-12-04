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
    <div className="w-full space-y-6 font-sans text-[#0F172A]">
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
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                        {item.caseId} · {item.nodeType === 'flow_bridge_handoff' ? 'FLOW BRIDGE' : 'HUMAN GATE'}
                      </span>
                      <span className="font-mono text-[13px] text-[#475569] tabular-nums">
                        {item.runId.slice(0, 8)}
                      </span>
                    </div>
                    <div className="mt-2 truncate font-display text-[1.0625rem] font-bold text-[#0F172A]">
                      {item.workflowName}
                    </div>
                    <div className="mt-1 truncate text-[14px] text-[#475569]">
                      {item.episodeTitle ?? `Node: ${item.nodeId}`} ·{' '}
                      <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                        {item.shots.length} shots
                      </span>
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
                      href="https://flow.google.com"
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
