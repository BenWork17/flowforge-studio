import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronUp,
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
  if (isWinner) return { label: 'Winner', className: 'border-[#EA580C] bg-[#FF5A1F] text-white' };
  if (take.status === 'rejected') return { label: 'Đã loại', className: 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]' };
  if (take.status === 'approved') return { label: 'Đã duyệt', className: 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]' };
  return { label: 'Chờ duyệt', className: 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]' };
}

function appendCacheBust(url: string, nonce: number): string {
  if (!url) return '';
  if (!nonce) return url;
  return `${url}${url.includes('?') ? '&' : '?'}t=${nonce}`;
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

  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimEndSec, setTrimEndSec] = useState(0);
  const [showManualTrim, setShowManualTrim] = useState(false);
  const [showTakeTools, setShowTakeTools] = useState(false);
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

  useEffect(() => {
    if (takes.length < 2) {
      setCompareMode(false);
      setTakeAId(takes[0]?.id ?? '');
      setTakeBId('');
      return;
    }
    if (!takes.some((t) => t.id === takeAId)) {
      setTakeAId(takes.find((t) => t.id === shot.selectedTakeId)?.id ?? takes[0]!.id);
    }
    if (!takes.some((t) => t.id === takeBId) || takeBId === takeAId) {
      const cand = [...takes].reverse().find((t) => t.id !== (takeAId || takes[0]!.id)) ?? takes[1]!;
      setTakeBId(cand.id);
    }
  }, [takes, shot.selectedTakeId, takeAId, takeBId]);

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

  const takeA = useMemo(() => takes.find((t) => t.id === takeAId) ?? takes[0] ?? null, [takes, takeAId]);
  const takeB = useMemo(() => takes.find((t) => t.id === takeBId) ?? takes[1] ?? takes[0] ?? null, [takes, takeBId]);

  const handleSelectWinner = async (take: BridgeTake): Promise<void> => {
    setSelectingTakeId(take.id);
    try {
      await api.selectTake(take.id);
      onSelectActiveTakeId(take.id);
      await onRefresh();
      pushToast({ tone: 'success', title: `Đã chọn Take v${take.takeNumber} làm Winner cho ${shot.shotCode}` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Chọn Take Winner thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setSelectingTakeId(null);
    }
  };

  const handleTrim = async (opts: { start: number; end: number | null; autoWarpTrim: boolean }): Promise<void> => {
    if (!activeTake) return;
    if (!opts.autoWarpTrim && (opts.end ?? activeTake.durationSec) - opts.start < 0.4) {
      pushToast({ tone: 'warning', title: 'Đoạn cắt phải đạt tối thiểu 0.40 giây' });
      return;
    }
    setTrimming(true);
    try {
      const res = await api.trimTake(activeTake.id, {
        trimStartSec: opts.start,
        trimEndSec: opts.end,
        autoWarpTrim: opts.autoWarpTrim,
      });
      setFrameCacheNonce(Date.now());
      if (res.lastFrameUrl) {
        setFreshLastFrameByTake((prev) => ({ ...prev, [activeTake.id]: res.lastFrameUrl! }));
      }
      await onRefresh();
      pushToast({
        tone: 'success',
        title: opts.autoWarpTrim
          ? `Đã cắt lỗi đầu/đuôi & tách Last Frame (${res.trimmedDurationSec.toFixed(2)}s)`
          : `Đã lưu mốc cắt ${formatSec(res.take.trimStartSec ?? opts.start)} → ${formatSec(res.take.trimEndSec ?? res.sourceDurationSec)}`,
      });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Cắt đoạn clip thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setTrimming(false);
    }
  };

  const handleUndoIngest = async (): Promise<void> => {
    if (!activeTake) return;
    setUndoingTake(true);
    try {
      await api.undoTakeIngest(activeTake.id);
      await onRefresh();
      pushToast({ tone: 'info', title: `Đã hoàn tác Take v${activeTake.takeNumber}` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Hoàn tác Take thất bại', description: err instanceof Error ? err.message : '' });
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
      pushToast({ tone: 'success', title: `Đã chuyển Take v${activeTake.takeNumber} sang ${res.targetShotCode}` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Chuyển Shot thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setReassigningTake(false);
    }
  };

  if (takes.length === 0) {
    return (
      <div className="rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/95 p-5 text-[14.5px] text-[#C2410C]">
        Chưa có clip video nào cho <strong>{shot.shotCode}</strong>. Tạo clip trên{' '}
        <a href="https://flow.google/" target="_blank" rel="noreferrer" className="font-bold underline">Google Flow</a>{' '}
        hoặc tải tệp <code className="font-mono font-semibold">.mp4</code> ở khung phía trên.
      </div>
    );
  }

  const activeVideoSrc = activeTake ? activeTake.videoUrl || resolveArtifactUrl(activeTake.filePath) : '';
  const rawLastFrameSrc = activeTake
    ? freshLastFrameByTake[activeTake.id] || activeTake.lastFrameUrl || resolveArtifactUrl(activeTake.lastFramePath)
    : '';
  const activeLastFrameSrc = appendCacheBust(rawLastFrameSrc, frameCacheNonce);
  const isActiveWinner = Boolean(activeTake && shot.selectedTakeId === activeTake.id);
  const activeSourceDur = activeTake ? Math.max(0.5, activeTake.durationSec) : 6;
  const effectiveTrimPreviewDur = Math.max(0, trimEndSec - trimStartSec);
  const isTrimValid = effectiveTrimPreviewDur >= 0.4;

  return (
    <div className="space-y-4">
      {/* Header + A/B Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-display text-base font-bold text-[#0F172A]">
            Các Take của {shot.shotCode} (<span className="font-mono text-[#C2410C]">{takes.length}</span>)
          </span>
          {shot.selectedTakeId && (
            <span className="inline-flex items-center gap-1 rounded bg-[#FF5A1F] px-2 py-0.5 font-mono text-[13px] font-bold text-white">
              <Crown className="h-3.5 w-3.5" /> Winner: v{takes.find((t) => t.id === shot.selectedTakeId)?.takeNumber ?? '?'}
            </span>
          )}
        </div>

        {takes.length >= 2 && (
          <button
            type="button"
            onClick={() => setCompareMode((v) => !v)}
            className={`min-h-[38px] px-3.5 py-1.5 text-sm ${compareMode ? 'btn-primary' : 'btn-secondary'}`}
          >
            <Columns2 className="h-4 w-4" />
            <span>{compareMode ? 'Đóng So Sánh A/B' : 'So Sánh A/B'}</span>
          </button>
        )}
      </div>

      {/* Multi-Take Strip */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {takes.map((take) => {
          const isWinner = shot.selectedTakeId === take.id;
          const isSelected = activeTake?.id === take.id;
          const badge = getTakeStatusBadge(take, isWinner);
          const effDur = getEffectiveDuration(take);
          const thumbSrc = freshLastFrameByTake[take.id] || take.lastFrameUrl || resolveArtifactUrl(take.lastFramePath);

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
              className={`cursor-pointer rounded-[10px] border p-3 transition-all ${
                isSelected
                  ? 'border-[#FF5A1F] bg-[#FFF7ED]/95 ring-1 ring-[#FF5A1F]/20'
                  : 'border-[#E2E8F0] bg-white hover:border-[#FDBA74]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  {thumbSrc ? (
                    <img src={appendCacheBust(thumbSrc, frameCacheNonce)} alt={`Take v${take.takeNumber}`} className="h-10 w-12 shrink-0 rounded border border-[#E2E8F0] bg-[#0F172A] object-cover" />
                  ) : (
                    <div className="flex h-10 w-12 shrink-0 items-center justify-center rounded border border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
                      <Film className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="font-mono text-sm font-bold text-[#0F172A]">
                      Take v{take.takeNumber}
                      {take.auditReport?.overallScore != null && (
                        <span className="ml-1.5 text-[13px] text-[#0369A1]">{take.auditReport.overallScore.toFixed(1)}/10</span>
                      )}
                    </div>
                    <div className="font-mono text-[13px] text-[#64748B]">
                      {take.resolution} · {effDur.toFixed(2)}s
                    </div>
                  </div>
                </div>

                {!isWinner ? (
                  <button
                    type="button"
                    disabled={selectingTakeId === take.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleSelectWinner(take);
                    }}
                    className="cursor-pointer rounded border border-[#FED7AA] bg-[#FFF7ED] px-2 py-1 text-[13px] font-bold text-[#C2410C] hover:bg-[#FFEDD5]"
                  >
                    Chọn
                  </button>
                ) : (
                  <span className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[13px] font-bold ${badge.className}`}>
                    <Crown className="h-3.5 w-3.5" /> Winner
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* A/B Side-by-Side OR Single Player + 1-Click Auto Warp Trim */}
      {compareMode && takeA && takeB ? (
        <div className="space-y-3 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-display text-base font-bold text-[#C2410C]">So Sánh A/B — {shot.shotCode}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void videoARef.current?.play().catch(() => {});
                  void videoBRef.current?.play().catch(() => {});
                }}
                className="btn-primary min-h-[36px] px-3 py-1 text-[13.5px]"
              >
                <Play className="h-3.5 w-3.5 fill-current" /> Phát cùng lúc
              </button>
              <button
                type="button"
                onClick={() => {
                  videoARef.current?.pause();
                  videoBRef.current?.pause();
                }}
                className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]"
              >
                <Pause className="h-3.5 w-3.5" /> Dừng
              </button>
              <button
                type="button"
                onClick={() => {
                  if (videoARef.current) videoARef.current.currentTime = takeA.trimStartSec ?? 0;
                  if (videoBRef.current) videoBRef.current.currentTime = takeB.trimStartSec ?? 0;
                }}
                className="btn-secondary min-h-[36px] px-3 py-1 text-[13.5px]"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Về đầu
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            {([
              { side: 'A', take: takeA, setId: setTakeAId, ref: videoARef },
              { side: 'B', take: takeB, setId: setTakeBId, ref: videoBRef },
            ] as const).map(({ side, take, setId, ref }) => {
              const isWinner = shot.selectedTakeId === take.id;
              const src = take.videoUrl || resolveArtifactUrl(take.filePath);
              return (
                <div key={side} className="space-y-2.5 rounded-[10px] border border-[#E2E8F0] bg-white p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <select value={take.id} onChange={(e) => setId(e.target.value)} className="input-control min-h-[34px] px-2 font-mono text-[13.5px] font-bold">
                      {takes.map((opt) => (
                        <option key={opt.id} value={opt.id}>Kênh {side}: Take v{opt.takeNumber} ({getEffectiveDuration(opt).toFixed(2)}s)</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={selectingTakeId === take.id || isWinner}
                      onClick={() => void handleSelectWinner(take)}
                      className={`min-h-[34px] px-3 py-1 text-[13px] ${isWinner ? 'btn-secondary' : 'btn-primary'}`}
                    >
                      <Crown className="h-3.5 w-3.5" /> {isWinner ? 'Winner' : `Chọn ${side}`}
                    </button>
                  </div>
                  <video ref={ref} key={src} src={src} controls className="h-52 w-full rounded-[9px] bg-[#0F172A] object-contain" />
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        activeTake && (
          <div className="space-y-3.5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2.5 rounded-[12px] border border-[#E2E8F0] bg-white p-4">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-bold text-[#0F172A]">Take v{activeTake.takeNumber}</span>
                  <span className="font-mono text-[13px] text-[#64748B]">
                    {activeTake.resolution} · {getEffectiveDuration(activeTake).toFixed(2)}s
                  </span>
                </div>
                <video key={activeVideoSrc} src={activeVideoSrc} controls className="h-52 w-full rounded-[10px] bg-[#0F172A] object-contain" />
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={selectingTakeId === activeTake.id || isActiveWinner}
                    onClick={() => void handleSelectWinner(activeTake)}
                    className={`min-h-[36px] px-3 py-1 text-[13.5px] ${isActiveWinner ? 'btn-secondary' : 'btn-primary'}`}
                  >
                    {isActiveWinner ? <Check className="h-4 w-4 text-[#047857]" /> : <Crown className="h-4 w-4" />}
                    <span>{isActiveWinner ? 'Đang là Winner' : 'Chọn làm Winner'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowTakeTools((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1 text-[13px] font-semibold text-[#64748B] hover:text-[#C2410C]"
                  >
                    <span>Chuyển Shot / Hoàn tác</span>
                    {showTakeTools ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                </div>

                {showTakeTools && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2.5">
                    <button
                      type="button"
                      disabled={undoingTake}
                      onClick={() => void handleUndoIngest()}
                      className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-[7px] border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-1 text-[13px] font-semibold text-[#C2410C]"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      <span>{undoingTake ? 'Đang hoàn tác...' : 'Hoàn tác nạp'}</span>
                    </button>
                    {allShots.length > 1 && (
                      <div className="flex items-center gap-1.5">
                        <select value={reassignTargetShotId} onChange={(e) => setReassignTargetShotId(e.target.value)} className="input-control min-h-[34px] px-2 font-mono text-[13px]">
                          <option value="">Chuyển sang shot...</option>
                          {allShots.filter((s) => s.id !== shot.id).map((s) => (
                            <option key={s.id} value={s.id}>{s.shotCode}</option>
                          ))}
                        </select>
                        <button type="button" disabled={!reassignTargetShotId || reassigningTake} onClick={() => void handleReassignTake()} className="btn-secondary min-h-[34px] px-2.5 py-1 text-[13px]">
                          <ArrowRightLeft className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-2.5 rounded-[12px] border border-[#E2E8F0] bg-white p-4">
                <div className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-1.5 font-bold text-[#047857]">
                    <ImageIcon className="h-4 w-4" /> last_frame.png
                  </span>
                  <span className="font-mono text-[13px] text-[#64748B]">Match-Cut Anchor</span>
                </div>
                {activeLastFrameSrc ? (
                  <img src={activeLastFrameSrc} alt="Clean last frame" className="h-52 w-full rounded-[10px] border border-[#E2E8F0] bg-[#0F172A] object-contain" />
                ) : (
                  <div className="flex h-52 items-center justify-center rounded-[10px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] text-sm text-[#64748B]">
                    Chưa có last_frame.png
                  </div>
                )}
              </div>
            </div>

            {/* 1-Click Auto Warp Trim Front & Center + Collapsible Manual Sliders */}
            <div className="space-y-3 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={trimming}
                  onClick={() => {
                    const autoStart = activeSourceDur >= 1.6 ? 0.4 : Number((activeSourceDur * 0.15).toFixed(2));
                    const autoEnd = activeSourceDur >= 1.6 ? Number((activeSourceDur - 0.4).toFixed(2)) : Number((activeSourceDur * 0.85).toFixed(2));
                    void handleTrim({ start: autoStart, end: autoEnd, autoWarpTrim: true });
                  }}
                  className="btn-primary min-h-[40px] px-4 py-2 text-sm"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>{trimming ? 'Đang cắt...' : 'Tự cắt đầu/đuôi lỗi AI (0.4s)'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowManualTrim((v) => !v)}
                  className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-[13.5px]"
                >
                  <Scissors className="h-4 w-4 text-[#EA580C]" />
                  <span>Chỉnh cắt chi tiết</span>
                  {showManualTrim ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>
              </div>

              {showManualTrim && (
                <div className="space-y-3 border-t border-[#FED7AA] pt-3">
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="rounded-[9px] border border-[#E2E8F0] bg-white p-3">
                      <div className="flex items-center justify-between text-[13.5px] font-semibold">
                        <span>Cắt đầu (Start)</span>
                        <span className="font-mono text-[#C2410C]">{formatSec(trimStartSec)}</span>
                      </div>
                      <input type="range" min={0} max={Math.max(0, Number((activeSourceDur - 0.4).toFixed(2)))} step={0.05} value={trimStartSec} onChange={(e) => setTrimStartSec(Number(e.target.value))} className="range-orange mt-2 w-full" />
                    </div>
                    <div className="rounded-[9px] border border-[#E2E8F0] bg-white p-3">
                      <div className="flex items-center justify-between text-[13.5px] font-semibold">
                        <span>Cắt đuôi (End)</span>
                        <span className="font-mono text-[#C2410C]">{formatSec(trimEndSec)}</span>
                      </div>
                      <input type="range" min={0.4} max={Number(activeSourceDur.toFixed(2))} step={0.05} value={trimEndSec} onChange={(e) => setTrimEndSec(Number(e.target.value))} className="range-orange mt-2 w-full" />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[13.5px]">
                    <span className="font-mono text-[#475569]">
                      Giữ lại: <strong>{effectiveTrimPreviewDur.toFixed(2)}s</strong> / {activeSourceDur.toFixed(2)}s
                    </span>
                    <div className="flex gap-2">
                      <button type="button" disabled={trimming} onClick={() => void handleTrim({ start: 0, end: null, autoWarpTrim: false })} className="btn-secondary min-h-[36px] px-3 py-1 text-[13px]">
                        Đặt lại gốc
                      </button>
                      <button type="button" disabled={trimming || !isTrimValid} onClick={() => void handleTrim({ start: trimStartSec, end: trimEndSec, autoWarpTrim: false })} className="btn-primary min-h-[36px] px-3.5 py-1 text-[13px]">
                        Lưu Trim
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )
      )}
    </div>
  );
}
