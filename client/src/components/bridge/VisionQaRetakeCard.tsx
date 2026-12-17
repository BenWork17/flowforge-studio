import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Image as ImageIcon,
  RefreshCw,
  Scissors,
  Send,
  Settings,
  Sliders,
  Sparkles,
  Wrench,
} from 'lucide-react';
import type {
  BridgeQueueIngredient,
  BridgeShot,
  BridgeTake,
  ContinuityAxisKey,
  ContinuityAuditRubric,
} from '@shared/index';
import { findPromptJargonLeaks, sanitizeFlowPrompt } from '@shared/prompt-sanitizer';
import { api, resolveArtifactUrl } from '@/lib/api';
import { navigateTo } from '@/lib/router';
import { useStudioStore } from '@/lib/store';

interface VisionQaRetakeCardProps {
  shot: BridgeShot;
  take: BridgeTake | null;
  ingredients: BridgeQueueIngredient[];
  geminiConfigured: boolean;
  directorNotes: string;
  onDirectorNotesChange: (notes: string) => void;
  onRefresh: () => Promise<void>;
}

const AXIS_DEFINITIONS: Array<{ key: ContinuityAxisKey; label: string }> = [
  { key: 'character_identity', label: '1. Nhận diện nhân vật' },
  { key: 'wardrobe_props', label: '2. Trang phục & đạo cụ' },
  { key: 'lighting_palette', label: '3. Ánh sáng & bảng màu' },
  { key: 'camera_motion', label: '4. Chuyển động camera' },
  { key: 'artifacts_text_warp', label: '5. Sạch lỗi vật lý / chữ' },
];

const KEYFRAME_LABEL_VI: Record<'head' | 'mid' | 'tail', string> = {
  head: 'Đầu',
  mid: 'Giữa',
  tail: 'Cuối',
};

const SEVERITY_BADGE: Record<'low' | 'medium' | 'high', { label: string; className: string }> = {
  high: { label: 'Nghiêm trọng', className: 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]' },
  medium: { label: 'Trung bình', className: 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]' },
  low: { label: 'Nhẹ', className: 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]' },
};

export function VisionQaRetakeCard({
  shot,
  take,
  ingredients,
  geminiConfigured,
  directorNotes,
  onDirectorNotesChange,
  onRefresh,
}: VisionQaRetakeCardProps): React.ReactElement {
  const pushToast = useStudioStore((s) => s.pushToast);

  const [auditing, setAuditing] = useState(false);
  const [applyingTrim, setApplyingTrim] = useState(false);
  const [applyingRetake, setApplyingRetake] = useState(false);
  const [liveRubric, setLiveRubric] = useState<ContinuityAuditRubric | null>(null);
  const [showManualSliders, setShowManualSliders] = useState(false);

  const [manualScores, setManualScores] = useState<Record<ContinuityAxisKey, number>>({
    character_identity: 8.5,
    wardrobe_props: 8.0,
    lighting_palette: 8.5,
    camera_motion: 8.0,
    artifacts_text_warp: 8.5,
  });

  const [retakePrompt, setRetakePrompt] = useState('');
  const [negativeAdditionsText, setNegativeAdditionsText] = useState('');
  const [retakeReason, setRetakeReason] = useState('');

  const rubric: ContinuityAuditRubric | null = liveRubric ?? take?.auditReport ?? null;

  useEffect(() => {
    setLiveRubric(null);
  }, [take?.id]);

  useEffect(() => {
    const activeRubric = liveRubric ?? take?.auditReport ?? null;
    setRetakePrompt(
      activeRubric?.retakeFixPrompt?.trim()
        ? activeRubric.retakeFixPrompt
        : shot.promptDna.compiledPrompt,
    );
    setNegativeAdditionsText(
      activeRubric?.negativePromptAdditions?.length
        ? activeRubric.negativePromptAdditions.join(', ')
        : '',
    );
    setRetakeReason(
      activeRubric?.defects?.length
        ? activeRubric.defects.slice(0, 2).map((d) => d.description).join('; ')
        : directorNotes || '',
    );
    if (activeRubric && !activeRubric.visionScored && activeRubric.axes.length > 0) {
      setManualScores((prev) => {
        const next = { ...prev };
        for (const ax of activeRubric.axes) {
          if (typeof ax.score === 'number') next[ax.key] = ax.score;
        }
        return next;
      });
    }
  }, [take?.id, take?.auditReport, liveRubric, shot.id, shot.promptDna.compiledPrompt, directorNotes]);

  const threeKeyframes = useMemo(() => {
    const fromRubric = rubric?.keyframes ?? [];
    if (fromRubric.length > 0) {
      return fromRubric.map((kf) => ({
        label: kf.label,
        timeSec: kf.timeSec,
        url: resolveArtifactUrl(kf.url),
      }));
    }
    return (take?.keyframes ?? []).map((kf) => ({
      label: kf.label,
      timeSec: kf.timeSec,
      url: resolveArtifactUrl(kf.url || kf.path),
    }));
  }, [rubric?.keyframes, take?.keyframes]);

  const referencedBibleAssets = useMemo(() => {
    if (ingredients.length === 0) return [];
    const byId = new Map(ingredients.map((i) => [i.id, i]));
    const picked = shot.referenceAssetIds
      .map((id) => byId.get(id))
      .filter((x): x is BridgeQueueIngredient => Boolean(x));
    return (picked.length > 0 ? picked : ingredients).slice(0, 3);
  }, [ingredients, shot.referenceAssetIds]);

  const handleRunVisionAudit = async (): Promise<void> => {
    if (!take) return;
    setAuditing(true);
    try {
      const res = await api.auditRenderTake(take.id, {
        manualScores: geminiConfigured ? undefined : manualScores,
        notes: directorNotes,
        useLiveVisionIfAvailable: geminiConfigured,
      });
      setLiveRubric(res.audit);
      await onRefresh();
      pushToast({
        tone: res.audit.visionScored ? 'success' : 'info',
        title: res.audit.visionScored
          ? `Gemini Vision chấm ${res.audit.overallScore?.toFixed(1) ?? 'N/A'}/10`
          : 'Đã tách 3 khung hình thật & đo ffprobe',
      });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Kiểm định Vision QA thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setAuditing(false);
    }
  };

  const handleApplyRecommendedTrim = async (): Promise<void> => {
    if (!take || !rubric) return;
    setApplyingTrim(true);
    try {
      const res = await api.trimTake(take.id, {
        trimStartSec: Math.max(0, rubric.recommendedTrimStartSec ?? 0),
        trimEndSec: rubric.recommendedTrimEndSec ?? null,
        autoWarpTrim: false,
      });
      await onRefresh();
      pushToast({ tone: 'success', title: `Đã áp dụng Trim AI đề xuất (${res.trimmedDurationSec.toFixed(2)}s)` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Áp dụng Trim thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setApplyingTrim(false);
    }
  };

  const handleApplySurgicalRetake = async (): Promise<void> => {
    if (!take) return;
    const cleaned = sanitizeFlowPrompt(retakePrompt);
    if (!cleaned) return;
    const negList = negativeAdditionsText.split(',').map((s) => s.trim()).filter(Boolean);
    setApplyingRetake(true);
    try {
      await api.applyTakeRetake(take.id, {
        patchedPrompt: cleaned,
        negativePromptAdditions: negList.length > 0 ? negList : undefined,
        reason: retakeReason.trim() || directorNotes.trim() || 'Surgical Retake từ Vision QA',
      });
      await onRefresh();
      pushToast({ tone: 'success', title: `Đã cập nhật Prompt sửa lỗi & bắn sang Side-Panel (${shot.shotCode})` });
    } catch (err) {
      pushToast({ tone: 'error', title: 'Áp dụng Surgical Retake thất bại', description: err instanceof Error ? err.message : '' });
    } finally {
      setApplyingRetake(false);
    }
  };

  if (!take) {
    return (
      <div className="rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/90 p-5 text-[14.5px] text-[#C2410C]">
        Chưa có clip Take nào để kiểm định cho <strong>{shot.shotCode}</strong>.
      </div>
    );
  }

  const isLiveVision = Boolean(rubric?.visionScored);
  const hasRecommendedTrim =
    rubric != null &&
    (typeof rubric.recommendedTrimStartSec === 'number' ||
      typeof rubric.recommendedTrimEndSec === 'number');
  const retakeLeaks = findPromptJargonLeaks(retakePrompt);

  return (
    <div className="space-y-4">
      {/* Header + Primary Audit Trigger */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Eye className="h-5 w-5 text-[#EA580C]" />
          <h3 className="font-display text-base font-bold text-[#0F172A]">
            3-Frame Vision QA &amp; Surgical Retake
          </h3>
          <span className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 font-mono text-[13px] font-bold">
            Take v{take.takeNumber}
          </span>
          {isLiveVision && rubric?.overallScore != null && (
            <span className="rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#047857]">
              {rubric.overallScore.toFixed(1)}/10
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!geminiConfigured && (
            <button
              type="button"
              onClick={() => navigateTo('/settings')}
              className="btn-ghost min-h-[38px] px-3 py-1 text-[13px] text-[#C2410C]"
            >
              <Settings className="h-4 w-4" /> Thêm Gemini Key
            </button>
          )}
          <button
            type="button"
            disabled={auditing}
            onClick={() => void handleRunVisionAudit()}
            className="btn-primary min-h-[40px] px-4 py-1.5 text-sm"
          >
            {auditing ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            <span>
              {auditing
                ? 'Đang kiểm định...'
                : geminiConfigured
                  ? 'Chạy Gemini Vision QA'
                  : 'Tách 3 Frame & Đo ffprobe'}
            </span>
          </button>
        </div>
      </div>

      {/* 3-Frame Strip + Referenced Bible Thumbnails */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="space-y-2.5 rounded-[12px] border border-[#E2E8F0] bg-white p-4 xl:col-span-8">
          <div className="font-display text-[15px] font-bold text-[#0F172A]">
            3 Khung Hình Thực Tế (Đầu · Giữa · Cuối)
          </div>
          {threeKeyframes.length > 0 ? (
            <div className="grid grid-cols-3 gap-2.5">
              {threeKeyframes.map((kf) => (
                <div key={`${kf.label}-${kf.timeSec}`} className="overflow-hidden rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC]">
                  <img src={kf.url} alt={`${KEYFRAME_LABEL_VI[kf.label]} @ ${kf.timeSec}s`} className="h-32 w-full bg-[#0F172A] object-contain" />
                  <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-white px-2 py-1 font-mono text-[13px]">
                    <span className="font-bold">{KEYFRAME_LABEL_VI[kf.label]}</span>
                    <span className="text-[#C2410C]">{kf.timeSec.toFixed(2)}s</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex h-32 flex-col items-center justify-center gap-1.5 rounded-[9px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] text-sm text-[#64748B]">
              <ImageIcon className="h-5 w-5 text-[#EA580C]" />
              <span>Bấm nút kiểm định phía trên để trích 3 khung hình thật.</span>
            </div>
          )}
        </div>

        <div className="space-y-2.5 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/60 p-4 xl:col-span-4">
          <div className="font-display text-[15px] font-bold text-[#C2410C]">
            Ảnh Chuẩn Visual Bible ({referencedBibleAssets.length})
          </div>
          {referencedBibleAssets.length > 0 ? (
            <div className="space-y-2">
              {referencedBibleAssets.map((asset) => {
                const thumb = resolveArtifactUrl(asset.previewUrl);
                return (
                  <div key={asset.id} className="flex items-center gap-2.5 rounded-[9px] border border-[#FED7AA] bg-white p-2">
                    {thumb ? (
                      <img src={thumb} alt={asset.name} className="h-11 w-11 shrink-0 rounded object-cover" />
                    ) : (
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded border border-dashed border-[#FDBA74] text-[#EA580C]">
                        <ImageIcon className="h-4 w-4" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-[#0F172A]">{asset.name}</div>
                      <div className="truncate font-mono text-[13px] text-[#64748B]">{asset.roleTag || asset.assetType}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex h-32 items-center justify-center rounded-[9px] border border-dashed border-[#FDBA74] bg-white/80 p-3 text-center text-[13.5px] text-[#C2410C]">
              Chưa có ảnh Visual Bible cho shot này.
            </div>
          )}
        </div>
      </div>

      {/* Compact 1-Line ffprobe Diagnostics Strip */}
      {rubric?.ffprobeMetrics && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[9px] border border-[#BAE6FD] bg-[#F0F9FF]/75 px-4 py-2.5 font-mono text-[13.5px] text-[#0F172A]">
          <strong className="text-[#047857]">{rubric.ffprobeMetrics.width}×{rubric.ffprobeMetrics.height}</strong>
          <span>{rubric.ffprobeMetrics.durationSec.toFixed(2)}s</span>
          <span>{rubric.ffprobeMetrics.fps.toFixed(1)}fps · {rubric.ffprobeMetrics.codec}</span>
          <span className={rubric.ffprobeMetrics.hasAudio ? 'text-[#047857]' : 'text-[#C2410C]'}>
            {rubric.ffprobeMetrics.hasAudio ? 'Audio OK' : 'Không audio'}
          </span>
          <span className="text-[#64748B]">{(rubric.ffprobeMetrics.fileSizeBytes / 1024).toFixed(1)} KB</span>
        </div>
      )}

      {/* Live Vision Scores & Defects OR Collapsible Offline Manual 5-Axis Sliders */}
      {isLiveVision && rubric ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {rubric.axes.map((ax) => (
              <div key={ax.key} className="rounded-[9px] border border-[#E2E8F0] bg-white p-3">
                <div className="truncate text-[13px] font-semibold text-[#475569]">{ax.label}</div>
                <div className="mt-1 font-mono text-base font-bold text-[#0F172A]">
                  {ax.score !== null ? `${ax.score.toFixed(1)}/10` : 'N/A'}
                </div>
              </div>
            ))}
          </div>

          {rubric.defects && rubric.defects.length > 0 && (
            <div className="space-y-1.5 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2]/70 p-3.5 text-[13.5px]">
              {rubric.defects.map((defect, idx) => {
                const sev = SEVERITY_BADGE[defect.severity] ?? SEVERITY_BADGE.medium;
                return (
                  <div key={`${defect.axis}-${idx}`} className="flex items-center justify-between gap-2 rounded bg-white px-3 py-1.5">
                    <span>
                      <strong className="font-mono text-[#0F172A]">[{defect.axis}]</strong> {defect.description}
                    </span>
                    <span className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[13px] font-bold ${sev.className}`}>
                      {sev.label}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {hasRecommendedTrim && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] px-4 py-3 text-sm">
              <span className="text-[#0369A1]">
                <strong>AI đề xuất cắt mép clip:</strong> {(rubric.recommendedTrimStartSec ?? 0).toFixed(2)}s → {(rubric.recommendedTrimEndSec ?? take.durationSec).toFixed(2)}s
              </span>
              <button type="button" disabled={applyingTrim} onClick={() => void handleApplyRecommendedTrim()} className="btn-primary min-h-[36px] px-3.5 py-1 text-[13.5px]">
                <Scissors className="h-4 w-4" /> {applyingTrim ? 'Đang cắt...' : 'Áp dụng Trim AI'}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-[10px] border border-[#E2E8F0] bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setShowManualSliders((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between px-4 py-2.5 text-left text-sm font-semibold text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
          >
            <span className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[#EA580C]" />
              <span>Chấm thủ công 5 trục (Offline)</span>
            </span>
            {showManualSliders ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {showManualSliders && (
            <div className="grid grid-cols-1 gap-3 border-t border-[#E2E8F0] p-4 sm:grid-cols-2">
              {AXIS_DEFINITIONS.map((axis) => (
                <div key={axis.key} className="rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  <div className="flex items-center justify-between text-[13.5px] font-semibold">
                    <span>{axis.label}</span>
                    <span className="font-mono font-bold text-[#C2410C]">{manualScores[axis.key].toFixed(1)}/10</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={0.5}
                    value={manualScores[axis.key]}
                    onChange={(e) => setManualScores((prev) => ({ ...prev, [axis.key]: Number(e.target.value) }))}
                    className="range-orange mt-2 w-full"
                  />
                </div>
              ))}
              <div>
                <label className="mb-1 block text-[13.5px] font-semibold">Ghi chú Đạo diễn</label>
                <textarea rows={2} value={directorNotes} onChange={(e) => onDirectorNotesChange(e.target.value)} placeholder="Nhận xét về khuôn mặt, ánh sáng..." className="input-control w-full text-sm" />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Surgical Retake Box Front & Center */}
      <div className="space-y-3 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-display text-[15px] font-bold text-[#C2410C]">
            <Wrench className="h-4 w-4 text-[#EA580C]" />
            <span>Surgical Retake — Sửa Prompt &amp; Bắn Lại Side-Panel</span>
          </div>
          {retakeLeaks.length > 0 && (
            <button
              type="button"
              onClick={() => setRetakePrompt(sanitizeFlowPrompt(retakePrompt))}
              className="chip-warning cursor-pointer font-mono"
            >
              <AlertTriangle className="h-3.5 w-3.5" /> Lọc {retakeLeaks.length} từ khóa code
            </button>
          )}
        </div>

        <textarea
          rows={3}
          value={retakePrompt}
          onChange={(e) => setRetakePrompt(e.target.value)}
          placeholder="Prompt sửa lỗi để tạo Take mới trên Google Flow..."
          className="input-control w-full bg-white font-mono text-[13.5px] leading-relaxed"
        />

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <input
            type="text"
            value={negativeAdditionsText}
            onChange={(e) => setNegativeAdditionsText(e.target.value)}
            placeholder="Bổ sung Negative Prompt (extra fingers, warped logo...)"
            className="input-control w-full bg-white font-mono text-[13px]"
          />
          <input
            type="text"
            value={retakeReason}
            onChange={(e) => setRetakeReason(e.target.value)}
            placeholder={`Lý do loại Take v${take.takeNumber}...`}
            className="input-control w-full bg-white text-sm"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={applyingRetake || !retakePrompt.trim()}
            onClick={() => void handleApplySurgicalRetake()}
            className="btn-primary min-h-[40px] px-4 py-2 text-sm"
          >
            {applyingRetake ? <CheckCircle2 className="h-4 w-4 animate-pulse" /> : <Send className="h-4 w-4" />}
            <span>{applyingRetake ? 'Đang gửi...' : 'Áp dụng & Bắn Lại Side-Panel'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
