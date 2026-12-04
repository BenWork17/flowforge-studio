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
    <div className="mx-auto max-w-[1440px] space-y-6 p-6 font-sans text-[#1C1917]">
      {/* Top Row: Queue + Watch-Folder Diagnostics */}
      <div className="grid gap-6 xl:grid-cols-12">
        {/* Left Column: Paused Human Runs Inbox (Persisted in SQLite across restarts) */}
        <section className="flex flex-col space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)] xl:col-span-4">
          <div className="flex items-center justify-between gap-2 border-b border-[#E7E5E4] pb-3.5">
            <div>
              <h2 className="flex items-center gap-2 font-display text-base font-normal text-[#1C1917]">
                <Clapperboard className="h-4 w-4 text-[#D97706]" />
                <span>
                  Hàng Đợi paused_human (
                  <span className="font-mono tabular-nums">{queue.length}</span>)
                </span>
              </h2>
              <p className="mt-0.5 text-[11px] text-[#78716C]">
                Lưu bền vững trong SQLite WAL — không mất khi restart server
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadBridgeData()}
              className="rounded-[8px] border border-[#E7E5E4] bg-white p-2 text-[#57534E] transition-colors hover:border-[#92400E] hover:text-[#92400E]"
              title="Làm mới hàng đợi"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {queue.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-[#D6D3D1] bg-[#FEF3C7]/35 p-6 text-center text-xs text-[#78716C]">
              <CheckCircle2 className="mx-auto h-7 w-7 text-[#16A34A]" />
              <div className="mt-2 font-display text-sm font-normal text-[#1C1917]">
                Không có phiên nào đang tạm dừng
              </div>
              <p className="mt-1 text-[11px] text-[#78716C]">
                Hãy vào <strong className="font-mono text-[#92400E]">/studio</strong> và chạy 1 Case (VD: C2 Micro-Drama) để dừng tại Flow Bridge hoặc Human Gate 1/2/3.
              </p>
              <button
                type="button"
                onClick={() => navigateTo('/studio')}
                className="mt-3 rounded-[8px] bg-[#92400E] px-3.5 py-2 text-xs font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#78350F]"
              >
                Mở Flow Studio
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {queue.map((item) => {
                const key = `${item.runId}:${item.nodeId}`;
                const active = activeItem && `${activeItem.runId}:${activeItem.nodeId}` === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSelectedRunKey(key)}
                    className={`w-full rounded-[8px] border p-3.5 text-left transition-all ${
                      active
                        ? 'border-[#92400E] bg-white shadow-[0_4px_16px_rgba(146,64,14,0.10)] ring-1 ring-[#92400E]/15'
                        : 'border-[#E7E5E4] bg-white/80 hover:border-[#92400E]/45 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-[4px] border border-[#D97706]/25 bg-[#D97706]/12 px-2 py-0.5 font-mono text-[10px] font-bold text-[#B45309]">
                        {item.caseId} · {item.nodeType === 'flow_bridge_handoff' ? 'FLOW BRIDGE' : 'HUMAN GATE'}
                      </span>
                      <span className="font-mono text-[10px] text-[#78716C] tabular-nums">
                        {item.runId.slice(0, 8)}
                      </span>
                    </div>
                    <div className="mt-1.5 truncate font-display text-sm font-normal text-[#1C1917]">
                      {item.workflowName}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-[#78716C]">
                      {item.episodeTitle ?? `Node: ${item.nodeId}`} ·{' '}
                      <span className="font-mono tabular-nums">{item.shots.length} shots</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Watch-Folder Status Panel */}
          <div className="mt-auto rounded-[8px] border border-[#E7E5E4] bg-white p-3.5 text-xs shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-[#1C1917]">
                <FolderSearch className="h-4 w-4 text-[#92400E]" />
                Watch-Folder Cục Bộ
              </span>
              <span className="rounded-[4px] border border-[#84CC16]/35 bg-[#84CC16]/18 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#3F6212]">
                {inbox?.watching ? 'ACTIVE · 750ms' : 'READY'}
              </span>
            </div>
            <div className="mt-1.5 truncate font-mono text-[11px] font-medium text-[#92400E]">
              {inbox?.watchFolderPath ?? 'data/flow-inbox/'}
            </div>
            <div className="mt-1 text-[11px] text-[#78716C]">
              Bỏ qua tệp tải dở:{' '}
              <span className="font-mono text-[10px]">
                {(inbox?.ignoredExtensions ?? ['.crdownload', '.part', '.tmp']).join(', ')}
              </span>
            </div>
            {inbox && inbox.recentFiles.length > 0 && (
              <div className="mt-2.5 divide-y divide-[#F5F5F4] border-t border-[#F5F5F4] pt-2">
                {inbox.recentFiles.slice(0, 4).map((f) => (
                  <div
                    key={f.name}
                    className="flex items-center justify-between py-1 font-mono text-[11px] text-[#57534E] tabular-nums"
                  >
                    <span className="truncate">{f.name}</span>
                    <span className="shrink-0 text-[#78716C]">{Math.round(f.sizeBytes / 1024)} KB</span>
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
              <section className="space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E5E4] pb-3.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-[4px] border border-[#D97706]/25 bg-[#D97706]/12 px-2 py-0.5 font-mono text-xs font-bold text-[#B45309]">
                        PAUSED · {activeItem.nodeId}
                      </span>
                      <h2 className="font-display text-base font-normal text-[#1C1917]">
                        {activeItem.workflowName}
                      </h2>
                    </div>
                    <p className="mt-1 text-xs text-[#78716C]">
                      An toàn ToS 100%: Không auto-click DOM hay móc cookie Google Flow — tải Pack, dán Prompt hoặc tạo clip mẫu FFmpeg local.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleDownloadPack()}
                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[#92400E] px-3.5 py-2 text-xs font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#78350F]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Tải FlowProductionPack.zip</span>
                    </button>
                    <a
                      href="https://flow.google.com"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[#92400E] bg-transparent px-3 py-2 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#92400E]/[0.06]"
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
                            className={`rounded-[4px] border px-2.5 py-1.5 font-mono text-xs font-semibold tabular-nums transition-colors ${
                              sel
                                ? 'border-[#92400E] bg-[#92400E] text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)]'
                                : 'border-[#E7E5E4] bg-white text-[#1C1917] hover:border-[#92400E] hover:text-[#92400E]'
                            }`}
                          >
                            {shot.shotCode} ({shot.takes.length} take)
                          </button>
                        );
                      })}
                    </div>

                    {activeShot && (
                      <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-4 text-xs shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums">
                            <span className="font-bold text-[#92400E]">{activeShot.shotCode}</span>
                            <span className="rounded-[4px] border border-[#E7E5E4] bg-[#F5F5F4] px-2 py-0.5 text-[#1C1917]">
                              {activeShot.modelId}
                            </span>
                            <span className="rounded-[4px] border border-[#E7E5E4] bg-[#F5F5F4] px-2 py-0.5 text-[#1C1917]">
                              {activeShot.aspectRatio} · {activeShot.resolution} · {activeShot.durationSec}s
                            </span>
                            <span className="rounded-[4px] border border-[#E7E5E4] bg-[#F5F5F4] px-2 py-0.5 text-[#57534E]">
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
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-[8px] bg-[#92400E] px-3 py-1.5 text-[11px] font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#78350F]"
                          >
                            {copiedShotId === activeShot.id ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>{copiedShotId === activeShot.id ? 'Đã Copy' : '1-Click Copy Prompt'}</span>
                          </button>
                        </div>

                        <p className="mt-3 rounded-[8px] border border-[#E7E5E4] bg-[#FEF3C7]/40 p-3 font-mono text-[11px] leading-relaxed text-[#1C1917]">
                          {activeShot.promptDna.compiledPrompt}
                        </p>

                        {/* Ingredient Reference Checklist */}
                        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px]">
                          <span className="font-medium text-[#78716C]">Ingredients đính kèm:</span>
                          {activeShot.referenceAssetIds.length === 0 ? (
                            <span className="text-[#78716C]">Không có ảnh ref</span>
                          ) : (
                            activeShot.referenceAssetIds.map((refId) => (
                              <span
                                key={refId}
                                className="rounded-[4px] border border-[#92400E]/20 bg-[#FEF3C7] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#92400E]"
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
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-[8px] border-2 border-dashed p-4 transition-colors ${
                    dragOver
                      ? 'border-[#92400E] bg-[#FEF3C7]/75'
                      : 'border-[#D6D3D1] bg-white'
                  }`}
                >
                  <div className="text-xs">
                    <div className="font-semibold text-[#1C1917]">
                      Nạp Take Video (Kéo-thả MP4 tải từ Google Flow hoặc tạo clip mẫu FFmpeg local)
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#78716C]">
                      Ngay khi nhận MP4, server tự chạy{' '}
                      <code className="rounded-[4px] border border-[#E7E5E4] bg-[#FEF3C7]/50 px-1 py-0.5 font-mono text-[10px] text-[#92400E]">
                        ffprobe
                      </code>{' '}
                      &amp; trích{' '}
                      <code className="rounded-[4px] border border-[#16A34A]/25 bg-[#16A34A]/10 px-1 py-0.5 font-mono text-[10px] text-[#15803D]">
                        last_frame.png
                      </code>{' '}
                      để khóa Match-Cut cho shot kế tiếp.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={generatingSample}
                      onClick={() => void handleGenerateSampleTake()}
                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[#92400E] px-3.5 py-2 text-xs font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#78350F] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      <span>
                        {generatingSample
                          ? 'FFmpeg đang render...'
                          : 'Tạo clip mẫu bằng FFmpeg local'}
                      </span>
                    </button>
                    <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#92400E] bg-transparent px-3 py-2 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#92400E]/[0.06]">
                      <Upload className="h-3.5 w-3.5" />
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
              <section className="space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E5E4] pb-3.5">
                  <div className="flex items-center gap-2">
                    <Sliders className="h-4 w-4 text-[#92400E]" />
                    <h3 className="font-display text-base font-normal text-[#1C1917]">
                      Kiểm Định Liên Tục 5 Trục Trung Thực &amp; Quyết Định Đạo Diễn
                    </h3>
                  </div>
                  <span
                    className={`rounded-[4px] border px-2.5 py-1 font-mono text-[10px] font-semibold ${
                      health?.tracks.geminiApiConfigured
                        ? 'border-[#16A34A]/25 bg-[#16A34A]/12 text-[#15803D]'
                        : 'border-[#D97706]/25 bg-[#D97706]/12 text-[#B45309]'
                    }`}
                  >
                    {health?.tracks.geminiApiConfigured
                      ? 'LIVE · GEMINI VISION'
                      : 'DRY-RUN · FFPROBE THẬT + ĐẠO DIỄN TỰ CHẤM'}
                  </span>
                </div>

                {/* Real Take Video + Real last_frame.png + ffprobe metadata (rounded-[16px] media containers) */}
                {latestTake ? (
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-2.5 rounded-[8px] border border-[#E7E5E4] bg-white p-3.5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1.5 font-semibold text-[#1C1917]">
                          <Film className="h-3.5 w-3.5 text-[#92400E]" />
                          Take #{latestTake.takeNumber} ({latestTake.status})
                        </span>
                        <span className="font-mono text-[11px] text-[#78716C] tabular-nums">
                          {latestTake.resolution} · {latestTake.durationSec}s
                        </span>
                      </div>
                      <video
                        key={latestTake.filePath}
                        src={resolveArtifactUrl(latestTake.filePath)}
                        controls
                        className="h-44 w-full rounded-[16px] border border-[#E7E5E4] bg-[#1C1917] object-contain shadow-[0_2px_8px_rgba(146,64,14,0.08)]"
                      />
                    </div>

                    <div className="space-y-2.5 rounded-[8px] border border-[#E7E5E4] bg-white p-3.5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1.5 font-semibold text-[#15803D]">
                          <ImageIcon className="h-3.5 w-3.5" />
                          last_frame.png (FFmpeg trích thật)
                        </span>
                        <span className="font-mono text-[11px] text-[#78716C]">Match-Cut Anchor</span>
                      </div>
                      {latestTake.lastFramePath ? (
                        <div className="overflow-hidden rounded-[16px] border border-[#E7E5E4] bg-[#FEF3C7]/35 shadow-[0_2px_8px_rgba(146,64,14,0.08)]">
                          <img
                            src={resolveArtifactUrl(latestTake.lastFramePath)}
                            alt="Last Frame extracted by FFmpeg"
                            className="h-44 w-full object-contain"
                          />
                        </div>
                      ) : (
                        <div className="flex h-44 items-center justify-center rounded-[16px] border border-dashed border-[#D6D3D1] bg-[#FEF3C7]/30 text-xs text-[#78716C]">
                          Chưa có last_frame.png
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-[8px] border border-[#D97706]/30 bg-[#D97706]/10 p-4 text-xs text-[#92400E]">
                    Chưa có Take video nào cho shot này. Bấm <strong>&ldquo;Tạo clip mẫu bằng FFmpeg local&rdquo;</strong> ở trên (hoặc upload MP4) để sinh video &amp;{' '}
                    <code className="rounded-[4px] border border-[#D97706]/25 bg-white px-1 py-0.5 font-mono text-[11px] text-[#92400E]">
                      last_frame.png
                    </code>{' '}
                    thật, hoặc duyệt thẳng Gate nếu đây là Human Gate 1/3.
                  </div>
                )}

                {/* Honest Notice + ffprobe real metrics */}
                <div className="rounded-[8px] border border-[#0284C7]/25 bg-[#0284C7]/[0.06] p-4 text-xs">
                  <div className="flex items-start gap-2.5 text-[#1C1917]">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                    <div className="text-xs leading-relaxed text-[#57534E]">
                      <strong className="text-[#1C1917]">Cam kết trung thực kỹ thuật:</strong> Ở chế độ Dry-Run (khi chưa nhập{' '}
                      <code className="rounded-[4px] border border-[#E7E5E4] bg-white px-1 py-0.5 font-mono text-[11px] text-[#92400E]">
                        GEMINI_API_KEY
                      </code>
                      ), hệ thống tuyệt đối <strong className="text-[#1C1917]">không tự bịa điểm Vision AI giả</strong>. Thay vào đó, server đọc thông số kỹ thuật thật qua{' '}
                      <code className="rounded-[4px] border border-[#E7E5E4] bg-white px-1 py-0.5 font-mono text-[11px] text-[#92400E]">
                        ffprobe
                      </code>{' '}
                      và để Đạo diễn tự kéo 5 thanh trượt dưới đây (khi bật Live Key sẽ gọi Gemini Vision chấm 5 trục).
                    </div>
                  </div>

                  {latestTake?.auditReport?.ffprobeMetrics && (
                    <div className="mt-3 grid grid-cols-2 gap-2.5 border-t border-[#0284C7]/20 pt-3 font-mono text-xs tabular-nums sm:grid-cols-5">
                      <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-2">
                        <span className="block text-[9px] font-semibold text-[#78716C]">ĐỘ PHÂN GIẢI</span>
                        <span className="font-bold text-[#15803D]">
                          {latestTake.auditReport.ffprobeMetrics.width}×{latestTake.auditReport.ffprobeMetrics.height}
                        </span>
                      </div>
                      <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-2">
                        <span className="block text-[9px] font-semibold text-[#78716C]">THỜI LƯỢNG</span>
                        <span className="font-bold text-[#0369A1]">
                          {latestTake.auditReport.ffprobeMetrics.durationSec.toFixed(2)}s
                        </span>
                      </div>
                      <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-2">
                        <span className="block text-[9px] font-semibold text-[#78716C]">FPS / CODEC</span>
                        <span className="font-semibold text-[#1C1917]">
                          {latestTake.auditReport.ffprobeMetrics.fps.toFixed(1)} · {latestTake.auditReport.ffprobeMetrics.codec}
                        </span>
                      </div>
                      <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-2">
                        <span className="block text-[9px] font-semibold text-[#78716C]">AUDIO TRACK</span>
                        <span
                          className={
                            latestTake.auditReport.ffprobeMetrics.hasAudio
                              ? 'font-bold text-[#15803D]'
                              : 'font-bold text-[#B45309]'
                          }
                        >
                          {latestTake.auditReport.ffprobeMetrics.hasAudio ? 'Có âm thanh' : 'Im lặng'}
                        </span>
                      </div>
                      <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-2">
                        <span className="block text-[9px] font-semibold text-[#78716C]">DUNG LƯỢNG</span>
                        <span className="font-semibold text-[#1C1917]">
                          {(latestTake.auditReport.ffprobeMetrics.fileSizeBytes / 1024).toFixed(1)} KB
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* 5-Axis Director Rubric Sliders */}
                <div className="grid gap-3 sm:grid-cols-2">
                  {AXIS_DEFINITIONS.map((axis) => (
                    <div
                      key={axis.key}
                      className="rounded-[8px] border border-[#E7E5E4] bg-white p-3.5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#1C1917]">{axis.label}</span>
                        <span className="font-mono font-bold text-[#92400E] tabular-nums">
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
                        className="mt-2 w-full accent-[#92400E]"
                      />
                      <div className="mt-1 text-[11px] text-[#78716C]">{axis.hint}</div>
                    </div>
                  ))}
                  <div className="flex flex-col justify-between rounded-[8px] border border-[#E7E5E4] bg-white p-3.5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
                    <div>
                      <label className="block text-xs font-semibold text-[#1C1917]">
                        Ghi chú Đạo diễn / Yêu cầu sửa Drift
                      </label>
                      <textarea
                        rows={2}
                        value={directorNotes}
                        onChange={(e) => setDirectorNotes(e.target.value)}
                        placeholder="VD: Khớp ánh sáng neon tốt, duyệt ghép Master..."
                        className="mt-1.5 w-full rounded-[8px] border border-[#E7E5E4] bg-white p-2.5 text-xs text-[#1C1917] placeholder:text-[#78716C] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                      />
                    </div>
                    {latestTake && (
                      <button
                        type="button"
                        disabled={auditingTake}
                        onClick={() => void handleRunAudit()}
                        className="mt-2.5 inline-flex items-center justify-center gap-1.5 rounded-[8px] border border-[#92400E] bg-transparent py-2 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#92400E]/[0.06] disabled:cursor-not-allowed disabled:opacity-50"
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
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E7E5E4] pt-4">
                  <div className="flex flex-wrap gap-3 text-xs text-[#1C1917]">
                    {[
                      { id: 'ffprobe_verified', label: 'Đạt thông số kỹ thuật' },
                      { id: 'continuity_checked', label: 'Khớp Visual Bible' },
                      { id: 'vn_watermark_reviewed', label: 'Đã rà soát Watermark VN' },
                    ].map((chk) => (
                      <label key={chk.id} className="flex cursor-pointer items-center gap-1.5 font-medium">
                        <input
                          type="checkbox"
                          checked={checkedChecklist.includes(chk.id)}
                          onChange={() => toggleCheck(chk.id)}
                          className="h-4 w-4 rounded-[4px] accent-[#92400E]"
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
                        className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-[#DC2626]/35 bg-[#DC2626]/10 px-3.5 py-2 text-xs font-semibold text-[#DC2626] transition-colors hover:bg-[#DC2626]/15 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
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
                      className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[#92400E] px-4 py-2 text-xs font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#78350F] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>{resuming ? 'Đang nối tiếp DAG...' : 'Approve & Resume DAG'}</span>
                    </button>
                  </div>
                </div>
              </section>
            </>
          ) : (
            <div className="rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-10 text-center text-xs text-[#78716C] shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
              Chọn một mục đang chờ duyệt ở cột trái để thao tác Flow Companion Bridge &amp; Kiểm định 5 trục.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
