import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  Columns2,
  Crown,
  Film,
  Image as ImageIcon,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  Sparkles,
  Undo2,
} from 'lucide-react';
import type { BridgeShot, BridgeTake } from '@shared/index';
import { api, resolveArtifactUrl } from '@/lib/api';
import { useStudioStore } from '@/lib/store';

interface MultiTakeComparePanelProps {
  shot: BridgeShot;
  allShots: BridgeShot[];
  activeTakeId: string;
  onSelectActiveTakeId: (takeId: string) => void;
  onRefresh: () => Promise<void>;
  onShotChanged?: (shotId: string) => void;
}

function formatSec(val: number): string {
  return `${Math.max(0, val).toFixed(2)}s`;
}

function getEffectiveDuration(take: BridgeTake): number {
  const start = Math.max(0, Number(take.trimStartSec ?? 0));
  const end =
    typeof take.trimEndSec === 'number' && Number.isFinite(take.trimEndSec)
      ? Math.min(take.durationSec, take.trimEndSec)
      : take.durationSec;
  return Math.max(0, end - start);
}

function getTakeStatusBadge(
  take: BridgeTake,
  isWinner: boolean,
): { label: string; className: string } {
  if (isWinner) {
    return {
      label: 'Winner',
      className: 'border-[#EA580C] bg-[#FF5A1F] text-white',
    };
  }
  if (take.status === 'rejected') {
    return {
      label: 'Đã loại',
      className: 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]',
    };
  }
  if (take.status === 'approved') {
    return {
      label: 'Đã duyệt',
      className: 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]',
    };
  }
  return {
    label: 'Chờ duyệt',
    className: 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]',
  };
}

function appendCacheBust(url: string, nonce: number): string {
  if (!url) return '';
  if (!nonce) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}t=${nonce}`;
}

export function MultiTakeComparePanel({
  shot,
  allShots,
  activeTakeId,
  onSelectActiveTakeId,
  onRefresh,
  onShotChanged,
}: MultiTakeComparePanelProps): React.ReactElement {
  const pushToast = useStudioStore((s) => s.pushToast);

  const [compareMode, setCompareMode] = useState(false);
  const [takeAId, setTakeAId] = useState('');
  const [takeBId, setTakeBId] = useState('');

  // Trim controls for active take
  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimEndSec, setTrimEndSec] = useState<number>(0);
  const [trimming, setTrimming] = useState(false);
  const [selectingTakeId, setSelectingTakeId] = useState<string | null>(null);
  const [undoingTake, setUndoingTake] = useState(false);
  const [reassigningTake, setReassigningTake] = useState(false);
  const [reassignTargetShotId, setReassignTargetShotId] = useState('');
  const [frameCacheNonce, setFrameCacheNonce] = useState(0);
  const [freshLastFrameByTake, setFreshLastFrameByTake] = useState<Record<string, string>>({});

  const videoARef = useRef<HTMLVideoElement | null>(null);
  const videoBRef = useRef<HTMLVideoElement | null>(null);

  const takes = shot.takes;

  const activeTake: BridgeTake | null = useMemo(() => {
    if (takes.length === 0) return null;
    const found = takes.find((t) => t.id === activeTakeId);
    if (found) return found;
    if (shot.selectedTakeId) {
      const winner = takes.find((t) => t.id === shot.selectedTakeId);
      if (winner) return winner;
    }
    const nonRejected = [...takes].reverse().find((t) => t.status !== 'rejected');
    return nonRejected ?? takes[takes.length - 1] ?? null;
  }, [takes, activeTakeId, shot.selectedTakeId]);

  // Sync A/B picker defaults when shot/takes change
  useEffect(() => {
    if (takes.length < 2) {
      setCompareMode(false);
      setTakeAId(takes[0]?.id ?? '');
      setTakeBId('');
      return;
    }
    if (!takes.some((t) => t.id === takeAId)) {
      const preferredA =
        takes.find((t) => t.id === shot.selectedTakeId)?.id ?? takes[0]!.id;
      setTakeAId(preferredA);
    }
    if (!takes.some((t) => t.id === takeBId) || takeBId === takeAId) {
      const candidateB =
        [...takes].reverse().find((t) => t.id !== (takeAId || takes[0]!.id)) ?? takes[1]!;
      setTakeBId(candidateB.id);
    }
  }, [takes, shot.selectedTakeId, takeAId, takeBId]);

  // Sync trim slider inputs when activeTake changes
  useEffect(() => {
    if (!activeTake) {
      setTrimStartSec(0);
      setTrimEndSec(0);
      return;
    }
    const start = Math.max(0, Number(activeTake.trimStartSec ?? 0));
    const end =
      typeof activeTake.trimEndSec === 'number' && Number.isFinite(activeTake.trimEndSec)
        ? Math.min(activeTake.durationSec, activeTake.trimEndSec)
        : activeTake.durationSec;
    setTrimStartSec(Number(start.toFixed(2)));
    setTrimEndSec(Number(end.toFixed(2)));
  }, [activeTake?.id, activeTake?.trimStartSec, activeTake?.trimEndSec, activeTake?.durationSec]);

  const takeA = useMemo(
    () => takes.find((t) => t.id === takeAId) ?? takes[0] ?? null,
    [takes, takeAId],
  );
  const takeB = useMemo(
    () => takes.find((t) => t.id === takeBId) ?? takes[1] ?? takes[0] ?? null,
    [takes, takeBId],
  );

  const handleSelectWinner = async (take: BridgeTake): Promise<void> => {
    setSelectingTakeId(take.id);
    try {
      await api.selectTake(take.id);
      onSelectActiveTakeId(take.id);
      await onRefresh();
      pushToast({
        tone: 'success',
        title: `Đã chọn Take v${take.takeNumber} làm Winner cho ${shot.shotCode}`,
        description:
          'FFmpeg MasterVideo sẽ ưu tiên ghép đúng Take Winner này và bỏ qua mọi take bị loại.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Chọn Take Winner thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setSelectingTakeId(null);
    }
  };

  const handleTrim = async (opts: {
    start: number;
    end: number | null;
    autoWarpTrim: boolean;
  }): Promise<void> => {
    if (!activeTake) return;
    if (!opts.autoWarpTrim) {
      const resolvedEnd = opts.end ?? activeTake.durationSec;
      if (resolvedEnd - opts.start < 0.4) {
        pushToast({
          tone: 'warning',
          title: 'Đoạn cắt quá ngắn (< 0.4s)',
          description: 'Thời lượng sau khi cắt phải đạt tối thiểu 0.40 giây.',
        });
        return;
      }
    }

    setTrimming(true);
    try {
      const res = await api.trimTake(activeTake.id, {
        trimStartSec: opts.start,
        trimEndSec: opts.end,
        autoWarpTrim: opts.autoWarpTrim,
      });
      const nonce = Date.now();
      setFrameCacheNonce(nonce);
      if (res.lastFrameUrl) {
        setFreshLastFrameByTake((prev) => ({
          ...prev,
          [activeTake.id]: res.lastFrameUrl!,
        }));
      }
      await onRefresh();
      pushToast({
        tone: 'success',
        title: opts.autoWarpTrim
          ? `Đã cắt lỗi AI đầu/đuôi & tách Last Frame sạch (${res.trimmedDurationSec.toFixed(2)}s)`
          : `Đã lưu mốc cắt ${formatSec(res.take.trimStartSec ?? opts.start)} → ${formatSec(
              res.take.trimEndSec ?? res.sourceDurationSec,
            )}`,
        description:
          'Ảnh last_frame.png mới đã được trích từ khung sạch để nối mượt sang Shot kế tiếp.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Cắt đoạn clip (Trim) thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setTrimming(false);
    }
  };

  const handleUndoIngest = async (): Promise<void> => {
    if (!activeTake) return;
    setUndoingTake(true);
    try {
      const res = await api.undoTakeIngest(activeTake.id);
      await onRefresh();
      pushToast({
        tone: 'info',
        title: `Đã hoàn tác Take v${activeTake.takeNumber}`,
        description: `Shot trở về trạng thái ${res.shotStatus}. Bạn có thể nạp lại clip khác từ Google Flow.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Hoàn tác Take thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setUndoingTake(false);
    }
  };

  const handleReassignTake = async (): Promise<void> => {
    if (!activeTake || !reassignTargetShotId || reassignTargetShotId === shot.id) return;
    setReassigningTake(true);
    try {
      const res = await api.reassignTake(activeTake.id, { targetShotId: reassignTargetShotId });
      await onRefresh();
      onShotChanged?.(res.targetShotId);
      setReassignTargetShotId('');
      pushToast({
        tone: 'success',
        title: `Đã chuyển Take v${activeTake.takeNumber} sang ${res.targetShotCode}`,
        description: 'Metadata shot và hàng đợi kiểm định đã đồng bộ.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Chuyển Shot cho Take thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setReassigningTake(false);
    }
  };

  const syncPlayBoth = (): void => {
    const a = videoARef.current;
    const b = videoBRef.current;
    if (a) void a.play().catch(() => {});
    if (b) void b.play().catch(() => {});
  };

  const syncPauseBoth = (): void => {
    videoARef.current?.pause();
    videoBRef.current?.pause();
  };

  const syncRestartBoth = (): void => {
    if (videoARef.current) {
      videoARef.current.currentTime = takeA?.trimStartSec ?? 0;
    }
    if (videoBRef.current) {
      videoBRef.current.currentTime = takeB?.trimStartSec ?? 0;
    }
  };

  if (takes.length === 0) {
    return (
      <div className="rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/95 p-5 text-[15px] leading-relaxed text-[#C2410C]">
        Chưa có clip video nào cho <strong>{shot.shotCode}</strong>. Hãy tạo clip trên{' '}
        <a
          href="https://flow.google/"
          target="_blank"
          rel="noreferrer"
          className="font-bold underline"
        >
          Google Flow
        </a>{' '}
        (Chrome Side-Panel sẽ tự bắt clip tức thì qua SSE) hoặc kéo-thả tệp{' '}
        <code className="rounded-[6px] border border-[#FED7AA] bg-white px-1.5 py-0.5 font-mono text-[13.5px] font-semibold">
          .mp4
        </code>{' '}
        vào khung tải lên phía trên.
      </div>
    );
  }

  const activeVideoSrc = activeTake
    ? activeTake.videoUrl || resolveArtifactUrl(activeTake.filePath)
    : '';
  const rawLastFrameSrc = activeTake
    ? freshLastFrameByTake[activeTake.id] ||
      activeTake.lastFrameUrl ||
      resolveArtifactUrl(activeTake.lastFramePath)
    : '';
  const activeLastFrameSrc = appendCacheBust(rawLastFrameSrc, frameCacheNonce);
  const isActiveWinner = Boolean(activeTake && shot.selectedTakeId === activeTake.id);
  const activeSourceDur = activeTake ? Math.max(0.5, activeTake.durationSec) : 6;
  const effectiveTrimPreviewDur = Math.max(0, trimEndSec - trimStartSec);
  const isTrimValid = effectiveTrimPreviewDur >= 0.4;
  const hasExistingTrim = Boolean(
    activeTake &&
      ((activeTake.trimStartSec ?? 0) > 0.01 ||
        (typeof activeTake.trimEndSec === 'number' &&
          activeTake.trimEndSec < activeTake.durationSec - 0.01)),
  );

  return (
    <div className="space-y-5">
      {/* Header + A/B Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-display text-lg font-bold text-[#0F172A]">
            Tất Cả Take của {shot.shotCode} (
            <span className="font-mono text-[#C2410C] tabular-nums">{takes.length}</span>)
          </span>
          {shot.selectedTakeId && (
            <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#EA580C] bg-[#FF5A1F] px-2.5 py-0.5 font-mono text-[13px] font-bold text-white">
              <Crown className="h-3.5 w-3.5" />
              <span>
                Winner: v
                {takes.find((t) => t.id === shot.selectedTakeId)?.takeNumber ?? '?'}
              </span>
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={takes.length < 2}
          onClick={() => setCompareMode((v) => !v)}
          className={`min-h-[40px] shrink-0 whitespace-nowrap px-4 py-1.5 text-[14px] ${
            compareMode ? 'btn-primary' : 'btn-secondary'
          }`}
          title={
            takes.length < 2
              ? 'Cần ít nhất 2 take để so sánh A/B song song'
              : 'Chuyển chế độ so sánh 2 take song song'
          }
        >
          <Columns2 className="h-4 w-4" />
          <span>
            {compareMode
              ? 'Đang mở So Sánh A/B (Đóng)'
              : takes.length >= 2
                ? 'So Sánh A/B Song Song'
                : 'So Sánh A/B (cần ≥2 take)'}
          </span>
        </button>
      </div>

      {/* Multi-Take Strip: Renders ALL Takes (v1, v2, v3...) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {takes.map((take) => {
          const isWinner = shot.selectedTakeId === take.id;
          const isSelected = activeTake?.id === take.id;
          const badge = getTakeStatusBadge(take, isWinner);
          const effDur = getEffectiveDuration(take);
          const isTrimmed =
            (take.trimStartSec ?? 0) > 0.01 ||
            (typeof take.trimEndSec === 'number' && take.trimEndSec < take.durationSec - 0.01);
          const thumbSrc =
            freshLastFrameByTake[take.id] ||
            take.lastFrameUrl ||
            resolveArtifactUrl(take.lastFramePath);

          return (
            <div
              key={take.id}
              onClick={() => onSelectActiveTakeId(take.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectActiveTakeId(take.id);
                }
              }}
              className={`cursor-pointer rounded-[12px] border p-3.5 transition-all ${
                isSelected
                  ? 'border-[#FF5A1F] bg-[#FFF7ED]/95 shadow-xs ring-1 ring-[#FF5A1F]/25'
                  : 'border-[#E2E8F0] bg-white/90 hover:border-[#FDBA74] hover:bg-white'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  {thumbSrc ? (
                    <img
                      src={appendCacheBust(thumbSrc, frameCacheNonce)}
                      alt={`Take v${take.takeNumber}`}
                      className="h-11 w-14 shrink-0 rounded-[7px] border border-[#E2E8F0] bg-[#0F172A] object-cover"
                    />
                  ) : (
                    <div className="flex h-11 w-14 shrink-0 items-center justify-center rounded-[7px] border border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
                      <Film className="h-5 w-5" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[15px] font-bold text-[#0F172A] tabular-nums">
                        Take v{take.takeNumber}
                      </span>
                      {take.auditReport?.overallScore != null && (
                        <span className="rounded-[5px] border border-[#BAE6FD] bg-[#F0F9FF] px-1.5 py-0.5 font-mono text-[13px] font-bold text-[#0369A1] tabular-nums">
                          {take.auditReport.overallScore.toFixed(1)}/10
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 font-mono text-[13px] text-[#475569] tabular-nums">
                      {take.resolution} · {effDur.toFixed(2)}s
                      {isTrimmed && (
                        <span className="ml-1 font-semibold text-[#C2410C]">(đã cắt)</span>
                      )}
                    </div>
                  </div>
                </div>

                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-[6px] border px-2 py-0.5 font-mono text-[13px] font-bold ${badge.className}`}
                >
                  {isWinner && <Crown className="h-3.5 w-3.5" />}
                  <span>{badge.label}</span>
                </span>
              </div>

              {take.rerollReason && (
                <p className="mt-2 line-clamp-1 rounded-[6px] border border-[#FECACA] bg-[#FEF2F2]/80 px-2.5 py-1 text-[13px] text-[#B91C1C]">
                  Lý do loại: {take.rerollReason}
                </p>
              )}

              <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2.5">
                <span className="font-mono text-[13px] text-[#64748B]">
                  {take.engineTrack === 'flow_ui_bridge' ? 'Flow Bridge' : take.engineTrack}
                </span>
                <button
                  type="button"
                  disabled={selectingTakeId === take.id || isWinner}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleSelectWinner(take);
                  }}
                  className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-[7px] border px-2.5 py-1 text-[13px] font-bold transition-colors disabled:cursor-not-allowed ${
                    isWinner
                      ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                      : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C] hover:border-[#FF5A1F] hover:bg-[#FFEDD5]'
                  }`}
                >
                  {isWinner ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span>Đang là Winner</span>
                    </>
                  ) : (
                    <>
                      <Crown className="h-3.5 w-3.5" />
                      <span>
                        {selectingTakeId === take.id ? 'Đang chọn...' : 'Chọn làm Winner'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Side-by-Side A/B Compare Mode */}
      {compareMode && takeA && takeB ? (
        <div className="space-y-4 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#FED7AA] pb-3">
            <div className="flex items-center gap-2 font-display text-base font-bold text-[#C2410C]">
              <Columns2 className="h-5 w-5 text-[#EA580C]" />
              <span>Chế Độ So Sánh A/B Song Song — {shot.shotCode}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={syncPlayBoth}
                className="btn-primary min-h-[38px] px-3.5 py-1.5 text-[13.5px]"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Phát cùng lúc A &amp; B</span>
              </button>
              <button
                type="button"
                onClick={syncPauseBoth}
                className="btn-secondary min-h-[38px] px-3 py-1.5 text-[13.5px]"
              >
                <Pause className="h-4 w-4" />
                <span>Tạm dừng</span>
              </button>
              <button
                type="button"
                onClick={syncRestartBoth}
                className="btn-secondary min-h-[38px] px-3 py-1.5 text-[13.5px]"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Về đầu</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {(
              [
                { side: 'A', take: takeA, setId: setTakeAId, ref: videoARef },
                { side: 'B', take: takeB, setId: setTakeBId, ref: videoBRef },
              ] as const
            ).map(({ side, take, setId, ref }) => {
              const isWinner = shot.selectedTakeId === take.id;
              const src = take.videoUrl || resolveArtifactUrl(take.filePath);
              const badge = getTakeStatusBadge(take, isWinner);
              return (
                <div
                  key={side}
                  className="space-y-3 rounded-[12px] border border-[#E2E8F0] bg-white p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded-[6px] bg-[#0F172A] px-2.5 py-0.5 font-mono text-[13.5px] font-bold text-white">
                        Kênh {side}
                      </span>
                      <select
                        value={take.id}
                        onChange={(e) => setId(e.target.value)}
                        aria-label={`Chọn Take cho kênh ${side}`}
                        className="input-control min-h-[36px] px-2.5 py-1 font-mono text-[13.5px] font-bold"
                      >
                        {takes.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            Take v{opt.takeNumber} ({opt.resolution} · {getEffectiveDuration(opt).toFixed(2)}s)
                          </option>
                        ))}
                      </select>
                    </div>
                    <span
                      className={`rounded-[6px] border px-2 py-0.5 font-mono text-[13px] font-bold ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>

                  <video
                    ref={ref}
                    key={src}
                    src={src}
                    controls
                    className="h-56 w-full rounded-[10px] border border-[#E2E8F0] bg-[#0F172A] object-contain"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[13.5px]">
                    <span className="font-mono text-[#475569] tabular-nums">
                      {take.resolution} · {getEffectiveDuration(take).toFixed(2)}s
                      {take.auditReport?.overallScore != null
                        ? ` · QA ${take.auditReport.overallScore.toFixed(1)}/10`
                        : ''}
                    </span>
                    <button
                      type="button"
                      disabled={selectingTakeId === take.id || isWinner}
                      onClick={() => void handleSelectWinner(take)}
                      className={`min-h-[38px] px-3.5 py-1.5 text-[13.5px] ${
                        isWinner ? 'btn-secondary' : 'btn-primary'
                      }`}
                    >
                      <Crown className="h-4 w-4" />
                      <span>
                        {isWinner
                          ? `Take v${take.takeNumber} là Winner`
                          : `Chọn ${side} (v${take.takeNumber}) làm Winner`}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        activeTake && (
          /* Single Active Take Player + Clean Last Frame + Precision Warp Trimmer */
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              {/* Left: Active Take Video Player + Winner / Undo / Reassign */}
              <div className="space-y-3 rounded-[12px] border border-[#E2E8F0] bg-white/95 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[14.5px]">
                  <span className="flex items-center gap-2 font-bold text-[#0F172A]">
                    <Film className="h-4 w-4 text-[#EA580C]" />
                    <span>
                      Take v{activeTake.takeNumber} ({getTakeStatusBadge(activeTake, isActiveWinner).label})
                    </span>
                  </span>
                  <span className="font-mono text-[13.5px] font-semibold text-[#475569] tabular-nums">
                    {activeTake.resolution} · {getEffectiveDuration(activeTake).toFixed(2)}s
                    {hasExistingTrim ? ` / gốc ${activeTake.durationSec.toFixed(2)}s` : ''}
                  </span>
                </div>

                <video
                  key={activeVideoSrc}
                  src={activeVideoSrc}
                  controls
                  className="h-56 w-full rounded-[12px] border border-[#E2E8F0] bg-[#0F172A] object-contain"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={selectingTakeId === activeTake.id || isActiveWinner}
                      onClick={() => void handleSelectWinner(activeTake)}
                      className={`min-h-[38px] px-3 py-1.5 text-[13.5px] ${
                        isActiveWinner ? 'btn-secondary' : 'btn-primary'
                      }`}
                    >
                      <Crown className="h-4 w-4" />
                      <span>
                        {isActiveWinner
                          ? 'Winner (selected_take_id)'
                          : selectingTakeId === activeTake.id
                            ? 'Đang chọn...'
                            : 'Chọn làm Winner'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={undoingTake}
                      onClick={() => void handleUndoIngest()}
                      className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-1.5 text-[13.5px] font-semibold text-[#C2410C] transition-colors hover:border-[#FF5A1F] hover:bg-[#FFEDD5] disabled:opacity-50"
                    >
                      <Undo2 className="h-4 w-4" />
                      <span>{undoingTake ? 'Đang hoàn tác...' : 'Hoàn tác'}</span>
                    </button>
                  </div>

                  {allShots.length > 1 && (
                    <div className="flex items-center gap-1.5">
                      <select
                        value={reassignTargetShotId}
                        onChange={(e) => setReassignTargetShotId(e.target.value)}
                        aria-label="Chọn shot đích để chuyển take"
                        className="input-control min-h-[38px] px-2.5 py-1 font-mono text-[13px]"
                      >
                        <option value="">Chuyển sang shot...</option>
                        {allShots
                          .filter((s) => s.id !== shot.id)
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

              {/* Right: Clean last_frame.png extracted from trimmed tail */}
              <div className="space-y-3 rounded-[12px] border border-[#E2E8F0] bg-white/95 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[14.5px]">
                  <span className="flex items-center gap-2 font-bold text-[#047857]">
                    <ImageIcon className="h-4 w-4" />
                    <span>last_frame.png (Khung Cuối Sạch)</span>
                  </span>
                  <span className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-mono text-[13px] font-semibold text-[#047857]">
                    {hasExistingTrim ? 'Đã tách sau Trim' : 'Match-Cut Anchor'}
                  </span>
                </div>
                {activeLastFrameSrc ? (
                  <div className="overflow-hidden rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC]">
                    <img
                      src={activeLastFrameSrc}
                      alt="Clean last frame extracted by FFmpeg"
                      className="h-56 w-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="flex h-56 items-center justify-center rounded-[12px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] text-[15px] text-[#475569]">
                    Chưa có last_frame.png
                  </div>
                )}
                <p className="text-[13.5px] leading-snug text-[#475569]">
                  Khung này tự động truyền sang Chrome Side-Panel làm Start Frame của cảnh kế tiếp. Cắt bỏ 0.4s đuôi lỗi AI sẽ giúp ảnh nối cảnh không bị nhòe.
                </p>
              </div>
            </div>

            {/* Precision Warp Trimmer Bar */}
            <div className="space-y-4 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/75 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Scissors className="h-5 w-5 text-[#EA580C]" />
                  <div>
                    <div className="font-display text-base font-bold text-[#0F172A]">
                      Cắt Chính Xác &amp; Loại Bỏ Lỗi Biến Dạng Đầu/Đuôi AI (Warp Trimmer)
                    </div>
                    <div className="text-[13.5px] text-[#475569]">
                      Giữ lại đoạn đẹp nhất · Tự tách lại <code className="font-mono font-semibold text-[#047857]">last_frame.png</code> ở mốc cắt sạch
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={trimming}
                  onClick={() => {
                    const autoStart = activeSourceDur >= 1.6 ? 0.4 : Number((activeSourceDur * 0.15).toFixed(2));
                    const autoEnd =
                      activeSourceDur >= 1.6
                        ? Number((activeSourceDur - 0.4).toFixed(2))
                        : Number((activeSourceDur * 0.85).toFixed(2));
                    void handleTrim({
                      start: autoStart,
                      end: autoEnd,
                      autoWarpTrim: true,
                    });
                  }}
                  className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14px]"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>
                    {trimming
                      ? 'Đang cắt & tách Last Frame...'
                      : 'Tự cắt đầu/đuôi lỗi AI (0.4s) & Tách Last Frame sạch'}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                <div className="space-y-1.5 rounded-[10px] border border-[#E2E8F0] bg-white p-3.5 md:col-span-5">
                  <div className="flex items-center justify-between text-[13.5px] font-semibold text-[#0F172A]">
                    <span>Cắt đầu (Trim Start)</span>
                    <input
                      type="number"
                      min={0}
                      max={Math.max(0, Number((activeSourceDur - 0.4).toFixed(2)))}
                      step={0.05}
                      value={trimStartSec}
                      onChange={(e) => setTrimStartSec(Math.max(0, Number(e.target.value) || 0))}
                      className="input-control min-h-[34px] w-24 px-2 py-1 text-right font-mono text-[13.5px] font-bold tabular-nums"
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, Number((activeSourceDur - 0.4).toFixed(2)))}
                    step={0.05}
                    value={trimStartSec}
                    onChange={(e) => setTrimStartSec(Number(e.target.value))}
                    className="range-orange w-full"
                  />
                </div>

                <div className="space-y-1.5 rounded-[10px] border border-[#E2E8F0] bg-white p-3.5 md:col-span-5">
                  <div className="flex items-center justify-between text-[13.5px] font-semibold text-[#0F172A]">
                    <span>Cắt đuôi (Trim End)</span>
                    <input
                      type="number"
                      min={0.4}
                      max={Number(activeSourceDur.toFixed(2))}
                      step={0.05}
                      value={trimEndSec}
                      onChange={(e) =>
                        setTrimEndSec(Math.min(activeSourceDur, Math.max(0.4, Number(e.target.value) || 0.4)))
                      }
                      className="input-control min-h-[34px] w-24 px-2 py-1 text-right font-mono text-[13.5px] font-bold tabular-nums"
                    />
                  </div>
                  <input
                    type="range"
                    min={0.4}
                    max={Number(activeSourceDur.toFixed(2))}
                    step={0.05}
                    value={trimEndSec}
                    onChange={(e) => setTrimEndSec(Number(e.target.value))}
                    className="range-orange w-full"
                  />
                </div>

                <div className="flex flex-col justify-between gap-2 rounded-[10px] border border-[#E2E8F0] bg-white p-3.5 md:col-span-2">
                  <div className="text-[13px] font-semibold text-[#475569]">Độ dài sau cắt</div>
                  <div
                    className={`font-mono text-lg font-bold tabular-nums ${
                      isTrimValid ? 'text-[#047857]' : 'text-[#DC2626]'
                    }`}
                  >
                    {effectiveTrimPreviewDur.toFixed(2)}s
                  </div>
                  <div className="font-mono text-[13px] text-[#64748B] tabular-nums">
                    Gốc {activeSourceDur.toFixed(2)}s
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="font-mono text-[13.5px] text-[#475569] tabular-nums">
                  Đoạn giữ lại: <strong>{formatSec(trimStartSec)}</strong> →{' '}
                  <strong>{formatSec(trimEndSec)}</strong>
                  {!isTrimValid && (
                    <span className="ml-2 font-sans font-bold text-[#DC2626]">
                      (Phải tối thiểu 0.40s!)
                    </span>
                  )}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={trimming}
                    onClick={() =>
                      void handleTrim({
                        start: 0,
                        end: null,
                        autoWarpTrim: false,
                      })
                    }
                    className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-[13.5px]"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>Đặt lại gốc</span>
                  </button>
                  <button
                    type="button"
                    disabled={trimming || !isTrimValid}
                    onClick={() =>
                      void handleTrim({
                        start: trimStartSec,
                        end: trimEndSec,
                        autoWarpTrim: false,
                      })
                    }
                    className="btn-secondary min-h-[38px] border-[#FF5A1F] bg-white px-4 py-1.5 text-[13.5px] font-bold text-[#C2410C]"
                  >
                    <Scissors className="h-4 w-4" />
                    <span>Lưu Trim &amp; Tách Last Frame</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )
      )}
    </div>
  );
}
