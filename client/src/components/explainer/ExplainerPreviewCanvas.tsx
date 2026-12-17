import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Monitor,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Volume2,
} from 'lucide-react';
import {
  EXPLAINER_SCENE_RENDERERS,
  type ExplainerAspectRatio,
  type ExplainerFps,
  type ExplainerProject,
  type ExplainerReadcheckReport,
} from '@shared/index';
import {
  computeSceneTimeline,
  renderExplainerFrame,
  resolveExplainerDimensions,
} from '@/lib/explainer-renderer';

interface ExplainerPreviewCanvasProps {
  project: ExplainerProject;
  activeSceneIndex: number;
  onSelectSceneIndex: (index: number) => void;
  onChangeAspectRatio: (aspectRatio: ExplainerAspectRatio) => void;
  onChangeFps: (fps: ExplainerFps) => void;
  readcheckReport: ExplainerReadcheckReport | null;
  onRunReadcheck: () => void;
}

function formatSec(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

export function ExplainerPreviewCanvas({
  project,
  activeSceneIndex,
  onSelectSceneIndex,
  onChangeAspectRatio,
  onChangeFps,
  readcheckReport,
  onRunReadcheck,
}: ExplainerPreviewCanvasProps): React.ReactElement {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playingRef = useRef(false);
  const timeRef = useRef(0);
  const lastRafRef = useRef<number | null>(null);
  const lastUiSyncRef = useRef(0);
  const projectRef = useRef(project);
  projectRef.current = project;

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [showQaDetails, setShowQaDetails] = useState(false);

  const timeline = useMemo(() => computeSceneTimeline(project.scenes), [project.scenes]);
  const totalDurationSec = useMemo(
    () => (timeline.length > 0 ? timeline[timeline.length - 1]!.endSec : 4),
    [timeline],
  );
  const dims = useMemo(
    () => resolveExplainerDimensions(project.aspectRatio, '720p'),
    [project.aspectRatio],
  );

  const rendererLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of EXPLAINER_SCENE_RENDERERS) {
      map.set(r.id, r.labelVi);
    }
    return map;
  }, []);

  // Derive which scene is currently under playhead
  const currentWindow = useMemo(() => {
    if (timeline.length === 0) return null;
    for (const win of timeline) {
      if (currentTimeSec < win.endSec) return win;
    }
    return timeline[timeline.length - 1] ?? null;
  }, [timeline, currentTimeSec]);

  // Helper to paint exact timestamp synchronously
  const paintAt = (tSec: number): void => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width !== dims.width || canvas.height !== dims.height) {
      canvas.width = dims.width;
      canvas.height = dims.height;
    }
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    renderExplainerFrame(ctx, projectRef.current, tSec);
  };

  // Re-paint immediately on every project/scene edit or aspect ratio change
  useEffect(() => {
    const safeT = Math.min(Math.max(0, timeRef.current), Math.max(0, totalDurationSec - 0.01));
    timeRef.current = safeT;
    setCurrentTimeSec(safeT);
    paintAt(safeT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, dims.width, dims.height, totalDurationSec]);

  // When user clicks a scene in the Editor while paused, jump preview to that scene's peak frame
  const prevActiveIdxRef = useRef(activeSceneIndex);
  useEffect(() => {
    if (prevActiveIdxRef.current === activeSceneIndex) return;
    prevActiveIdxRef.current = activeSceneIndex;
    if (playingRef.current) return;
    const targetWin = timeline[activeSceneIndex];
    if (!targetWin) return;
    const peakT = Math.min(
      totalDurationSec - 0.01,
      targetWin.startSec + targetWin.durationSec * 0.62,
    );
    timeRef.current = peakT;
    setCurrentTimeSec(peakT);
    paintAt(peakT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSceneIndex, timeline, totalDurationSec]);

  // 60fps / 30fps deterministic requestAnimationFrame playback loop
  useEffect(() => {
    playingRef.current = isPlaying;
    if (!isPlaying) {
      lastRafRef.current = null;
      return;
    }

    let rafId = 0;
    const frameIntervalMs = 1000 / project.fps;
    let accumMs = 0;

    const tick = (now: number): void => {
      if (!playingRef.current) return;
      if (lastRafRef.current === null) {
        lastRafRef.current = now;
      }
      const dtMs = Math.min(100, Math.max(0, now - lastRafRef.current));
      lastRafRef.current = now;
      accumMs += dtMs;

      if (accumMs >= frameIntervalMs * 0.85) {
        const stepSec = accumMs / 1000;
        accumMs = 0;
        let nextT = timeRef.current + stepSec;
        if (nextT >= totalDurationSec) {
          nextT = 0;
        }
        timeRef.current = nextT;
        paintAt(nextT);

        // Throttle React slider state update to ~20fps so canvas stays silky 60fps
        if (now - lastUiSyncRef.current >= 48) {
          lastUiSyncRef.current = now;
          setCurrentTimeSec(nextT);
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      lastRafRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, project.fps, totalDurationSec]);

  const handleTogglePlay = (): void => {
    if (!isPlaying && timeRef.current >= totalDurationSec - 0.05) {
      timeRef.current = 0;
      setCurrentTimeSec(0);
    }
    setIsPlaying((prev) => !prev);
  };

  const handlePlayFromStart = (): void => {
    timeRef.current = 0;
    setCurrentTimeSec(0);
    paintAt(0);
    setIsPlaying(true);
  };

  const handleScrub = (nextT: number): void => {
    const clamped = Math.max(0, Math.min(totalDurationSec - 0.01, nextT));
    timeRef.current = clamped;
    setCurrentTimeSec(clamped);
    paintAt(clamped);
    const hit = timeline.find((w) => clamped >= w.startSec && clamped < w.endSec);
    if (hit && hit.index !== activeSceneIndex) {
      prevActiveIdxRef.current = hit.index;
      onSelectSceneIndex(hit.index);
    }
  };

  const handleJumpToScene = (idx: number): void => {
    const win = timeline[idx];
    if (!win) return;
    prevActiveIdxRef.current = idx;
    onSelectSceneIndex(idx);
    const targetT = isPlaying
      ? win.startSec + 0.05
      : Math.min(totalDurationSec - 0.01, win.startSec + win.durationSec * 0.62);
    timeRef.current = targetT;
    setCurrentTimeSec(targetT);
    paintAt(targetT);
  };

  const failCount = readcheckReport?.issues.filter((i) => i.severity === 'fail').length ?? 0;
  const warnCount = readcheckReport?.issues.filter((i) => i.severity === 'warn').length ?? 0;
  const isPortrait = project.aspectRatio === '9:16';

  return (
    <div className="glass-card flex flex-col gap-3.5 p-4">
      {/* Top Control Bar: Aspect Ratio, FPS & Readcheck QA */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* 16:9 <-> 9:16 Instant Toggle */}
          <div
            className="inline-flex rounded-[9px] border border-[#E2E8F0] bg-[#F1F5F9]/90 p-0.5"
            role="group"
            aria-label="Tỉ lệ khung hình"
          >
            <button
              type="button"
              onClick={() => onChangeAspectRatio('16:9')}
              className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-[7px] px-3 text-[13.5px] font-bold transition-colors ${
                project.aspectRatio === '16:9'
                  ? 'bg-[#FF5A1F] text-white shadow-sm'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Monitor className="h-4 w-4" />
              <span>16:9</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeAspectRatio('9:16')}
              className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-[7px] px-3 text-[13.5px] font-bold transition-colors ${
                project.aspectRatio === '9:16'
                  ? 'bg-[#FF5A1F] text-white shadow-sm'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Smartphone className="h-4 w-4" />
              <span>9:16</span>
            </button>
          </div>

          {/* 30fps <-> 60fps Instant Toggle */}
          <div
            className="inline-flex rounded-[9px] border border-[#E2E8F0] bg-[#F1F5F9]/90 p-0.5"
            role="group"
            aria-label="Tốc độ khung hình"
          >
            <button
              type="button"
              onClick={() => onChangeFps(30)}
              className={`min-h-[34px] cursor-pointer rounded-[7px] px-2.5 font-mono text-[13px] font-bold transition-colors ${
                project.fps === 30
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              30fps
            </button>
            <button
              type="button"
              onClick={() => onChangeFps(60)}
              className={`min-h-[34px] cursor-pointer rounded-[7px] px-2.5 font-mono text-[13px] font-bold transition-colors ${
                project.fps === 60
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              60fps
            </button>
          </div>
        </div>

        {/* 1-Click Readcheck Visual QA Button + Status Pill */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onRunReadcheck();
              setShowQaDetails(true);
            }}
            className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-[8px] border px-3 text-[13.5px] font-bold transition-all ${
              !readcheckReport
                ? 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C] hover:border-[#FF5A1F]'
                : readcheckReport.status === 'pass'
                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                  : readcheckReport.status === 'warn'
                    ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
                    : 'border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]'
            }`}
          >
            {!readcheckReport ? (
              <ShieldCheck className="h-4 w-4" />
            ) : readcheckReport.status === 'pass' ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <AlertTriangle className="h-4 w-4" />
            )}
            <span>
              {!readcheckReport
                ? 'Kiểm tra Readcheck QA'
                : readcheckReport.status === 'pass'
                  ? `Readcheck Đạt · ${readcheckReport.checkedScenes} cảnh`
                  : failCount > 0
                    ? `Readcheck: ${failCount} lỗi · ${warnCount} cảnh báo`
                    : `Readcheck: ${warnCount} cảnh báo`}
            </span>
          </button>

          {readcheckReport && (
            <button
              type="button"
              onClick={() => setShowQaDetails((v) => !v)}
              className="btn-ghost min-h-[34px] border border-[#E2E8F0] px-2.5 text-[13px] text-[#475569]"
              title="Xem chi tiết kiểm định từng cảnh"
            >
              {showQaDetails ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
          )}
        </div>
      </div>

      {/* Interactive Live 60fps Canvas Stage */}
      <div className="relative flex w-full items-center justify-center overflow-hidden rounded-[12px] border border-[#CBD5E1]/90 bg-[#0B101D] p-2.5 shadow-inner">
        <canvas
          ref={canvasRef}
          width={dims.width}
          height={dims.height}
          onClick={handleTogglePlay}
          title="Nhấn để phát hoặc tạm dừng xem trước 60fps"
          className={`block cursor-pointer rounded-[8px] shadow-2xl transition-all ${
            isPortrait
              ? 'max-h-[520px] w-auto max-w-full aspect-[9/16]'
              : 'w-full max-w-full aspect-video max-h-[500px] object-contain'
          }`}
        />

        {/* Subtle Floating Active Scene Pill */}
        {currentWindow && (
          <div className="pointer-events-none absolute top-4 left-4 flex items-center gap-2 rounded-[8px] bg-[#0F172A]/82 px-3 py-1 text-[13px] font-semibold text-white backdrop-blur-md">
            <span className="h-2 w-2 rounded-full bg-[#FF5A1F]" />
            <span>
              Cảnh {currentWindow.index + 1}/{timeline.length}
            </span>
            <span className="text-[#CBD5E1]">·</span>
            <span className="max-w-[200px] truncate text-[#F8FAFC]">
              {rendererLabelMap.get(currentWindow.scene.templateId) ?? currentWindow.scene.templateId}
            </span>
          </div>
        )}
      </div>

      {/* Transport & Timeline Scrubber */}
      <div className="space-y-2.5 rounded-[10px] border border-[#E2E8F0] bg-white/85 p-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleTogglePlay}
            className="btn-primary min-h-[38px] px-4 py-1.5 text-[14px]"
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            <span>{isPlaying ? 'Tạm dừng' : 'Phát 60fps'}</span>
          </button>

          <button
            type="button"
            onClick={handlePlayFromStart}
            className="btn-secondary min-h-[38px] px-3 py-1.5 text-[13.5px]"
            title="Phát lại từ đầu"
          >
            <RotateCcw className="h-4 w-4 text-[#EA580C]" />
            <span>Từ đầu</span>
          </button>

          <div className="ml-auto flex items-center gap-2 font-mono text-[13.5px] font-bold text-[#0F172A] tabular-nums">
            <span className="text-[#EA580C]">{formatSec(currentTimeSec)}</span>
            <span className="text-[#94A3B8]">/</span>
            <span>{formatSec(totalDurationSec)}</span>
          </div>
        </div>

        {/* Continuous Scrubber Slider */}
        <input
          type="range"
          min={0}
          max={Math.max(0.1, totalDurationSec)}
          step={1 / project.fps}
          value={Math.min(currentTimeSec, totalDurationSec)}
          onChange={(e) => handleScrub(Number(e.target.value))}
          aria-label="Thanh tua thời gian Explainer"
          className="h-2.5 w-full cursor-pointer accent-[#FF5A1F]"
        />

        {/* Clickable Scene Beat Segments */}
        {timeline.length > 0 && (
          <div className="flex w-full gap-1.5 overflow-x-auto pb-0.5">
            {timeline.map((win) => {
              const isCurrent = currentWindow?.index === win.index;
              const isSelected = activeSceneIndex === win.index;
              const sceneIssues =
                readcheckReport?.issues.filter((i) => i.sceneIndex === win.index) ?? [];
              const hasFail = sceneIssues.some((i) => i.severity === 'fail');
              const hasWarn = sceneIssues.some((i) => i.severity === 'warn');
              const flexBasisPct = Math.max(12, (win.durationSec / totalDurationSec) * 100);

              return (
                <button
                  key={win.scene.id}
                  type="button"
                  onClick={() => handleJumpToScene(win.index)}
                  style={{ flex: `${flexBasisPct} 1 0%` }}
                  title={`Cảnh ${win.index + 1}: ${win.scene.title} (${win.durationSec}s)`}
                  className={`flex min-h-[36px] min-w-[78px] cursor-pointer items-center justify-between gap-1.5 rounded-[8px] border px-2.5 py-1 text-left transition-all ${
                    isCurrent || isSelected
                      ? 'border-[#FF5A1F] bg-[#FFF7ED] text-[#C2410C] shadow-sm'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155] hover:border-[#FDBA74] hover:bg-[#FFF7ED]/50'
                  }`}
                >
                  <span className="truncate text-[13px] font-bold">
                    #{win.index + 1} {win.scene.title}
                  </span>
                  <span className="flex shrink-0 items-center gap-1 font-mono text-[13px] text-[#64748B] tabular-nums">
                    {hasFail && (
                      <span
                        className="h-2 w-2 rounded-full bg-[#EF4444]"
                        title="Cảnh có lỗi Readcheck"
                      />
                    )}
                    {!hasFail && hasWarn && (
                      <span
                        className="h-2 w-2 rounded-full bg-[#F59E0B]"
                        title="Cảnh có cảnh báo Readcheck"
                      />
                    )}
                    {win.durationSec}s
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Narration Caption Strip for Current Scene */}
      {currentWindow && currentWindow.scene.narrationVi.trim() && (
        <div className="flex items-start gap-2.5 rounded-[10px] border border-[#E2E8F0] bg-white/75 px-3.5 py-2.5 text-[14px] text-[#334155]">
          <Volume2 className="mt-0.5 h-4 w-4 shrink-0 text-[#EA580C]" />
          <div className="min-w-0 flex-1 leading-relaxed">
            <span className="mr-1.5 font-bold text-[#0F172A]">Lời dẫn Cảnh {currentWindow.index + 1}:</span>
            <span>{currentWindow.scene.narrationVi}</span>
          </div>
        </div>
      )}

      {/* Collapsible Readcheck QA Per-Scene Detail Drawer */}
      {readcheckReport && showQaDetails && (
        <div className="space-y-2 rounded-[10px] border border-[#E2E8F0] bg-white/95 p-3.5 text-[13.5px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-[#0F172A]">
              Báo cáo Readcheck QA ({readcheckReport.checkedScenes} cảnh · Max IoU:{' '}
              <span className="font-mono">{(readcheckReport.maxIoU * 100).toFixed(1)}%</span>)
            </div>
            <span
              className={`rounded-[6px] px-2.5 py-0.5 text-[13px] font-bold ${
                readcheckReport.passed
                  ? 'bg-[#ECFDF5] text-[#047857]'
                  : 'bg-[#FEF2F2] text-[#DC2626]'
              }`}
            >
              {readcheckReport.passed ? 'Đạt chuẩn hiển thị' : 'Cần rút gọn chữ ở cảnh báo đỏ'}
            </span>
          </div>

          {readcheckReport.issues.length === 0 ? (
            <div className="flex items-center gap-2 text-[#047857]">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                Toàn bộ {readcheckReport.checkedScenes} cảnh sạch 100% — không tràn mép, không chữ đè ở tỉ lệ{' '}
                {project.aspectRatio}.
              </span>
            </div>
          ) : (
            <div className="max-h-[160px] space-y-1.5 overflow-y-auto pr-1">
              {readcheckReport.issues.map((issue, idx) => (
                <button
                  key={`${issue.sceneId}-${idx}`}
                  type="button"
                  onClick={() => handleJumpToScene(issue.sceneIndex)}
                  className={`flex w-full cursor-pointer items-start gap-2 rounded-[8px] border px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                    issue.severity === 'fail'
                      ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] hover:bg-[#FEE2E2]'
                      : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7]'
                  }`}
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="flex-1">{issue.message}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
