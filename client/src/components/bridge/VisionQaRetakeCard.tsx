import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Image as ImageIcon,
  RefreshCw,
  Scissors,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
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

const AXIS_DEFINITIONS: Array<{ key: ContinuityAxisKey; label: string; hint: string }> = [
  {
    key: 'character_identity',
    label: '1. Nhận diện nhân vật',
    hint: 'Khuôn mặt, tóc, tỷ lệ cơ thể khớp ảnh Visual Bible',
  },
  {
    key: 'wardrobe_props',
    label: '2. Trang phục & đạo cụ',
    hint: 'Không biến dạng trang phục, đạo cụ, bao bì sản phẩm',
  },
  {
    key: 'lighting_palette',
    label: '3. Ánh sáng & bảng màu',
    hint: 'Khớp Lighting Lock và nhiệt màu cảnh liền trước',
  },
  {
    key: 'camera_motion',
    label: '4. Chuyển động camera',
    hint: 'Mượt, không giật hoặc xoay 360° gây vỡ hình',
  },
  {
    key: 'artifacts_text_warp',
    label: '5. Sạch lỗi vật lý / chữ',
    hint: 'Không thừa ngón tay, không méo nhãn / watermark',
  },
];

const KEYFRAME_LABEL_VI: Record<'head' | 'mid' | 'tail', string> = {
  head: 'Đầu (Head)',
  mid: 'Giữa (Mid)',
  tail: 'Cuối (Tail)',
};

const SEVERITY_BADGE: Record<'low' | 'medium' | 'high', { label: string; className: string }> = {
  high: {
    label: 'Nghiêm trọng',
    className: 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]',
  },
  medium: {
    label: 'Trung bình',
    className: 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]',
  },
  low: {
    label: 'Nhẹ',
    className: 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]',
  },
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

  const [manualScores, setManualScores] = useState<Record<ContinuityAxisKey, number>>({
    character_identity: 8.5,
    wardrobe_props: 8.0,
    lighting_palette: 8.5,
    camera_motion: 8.0,
    artifacts_text_warp: 8.5,
  });

  // Editable Surgical Retake prompt + negative additions + reason
  const [retakePrompt, setRetakePrompt] = useState('');
  const [negativeAdditionsText, setNegativeAdditionsText] = useState('');
  const [retakeReason, setRetakeReason] = useState('');

  const rubric: ContinuityAuditRubric | null = liveRubric ?? take?.auditReport ?? null;

  // Reset local rubric override and prefill retake fields when take or shot changes
  useEffect(() => {
    setLiveRubric(null);
  }, [take?.id]);

  useEffect(() => {
    const activeRubric = liveRubric ?? take?.auditReport ?? null;
    if (activeRubric?.retakeFixPrompt && activeRubric.retakeFixPrompt.trim()) {
      setRetakePrompt(activeRubric.retakeFixPrompt);
    } else {
      setRetakePrompt(shot.promptDna.compiledPrompt);
    }
    if (activeRubric?.negativePromptAdditions && activeRubric.negativePromptAdditions.length > 0) {
      setNegativeAdditionsText(activeRubric.negativePromptAdditions.join(', '));
    } else {
      setNegativeAdditionsText('');
    }
    if (activeRubric?.defects && activeRubric.defects.length > 0) {
      setRetakeReason(
        activeRubric.defects
          .slice(0, 2)
          .map((d) => d.description)
          .join('; '),
      );
    } else {
      setRetakeReason(directorNotes || '');
    }

    // Hydrate manual sliders if a prior manual rubric exists
    if (activeRubric && !activeRubric.visionScored && activeRubric.axes.length > 0) {
      setManualScores((prev) => {
        const next = { ...prev };
        for (const ax of activeRubric.axes) {
          if (typeof ax.score === 'number') {
            next[ax.key] = ax.score;
          }
        }
        return next;
      });
    }
  }, [take?.id, take?.auditReport, liveRubric, shot.id, shot.promptDna.compiledPrompt]);

  // Resolve the 3-frame strip (Đầu · Giữa · Cuối) from rubric.keyframes or take.keyframes
  const threeKeyframes = useMemo(() => {
    const fromRubric = rubric?.keyframes ?? [];
    if (fromRubric.length > 0) {
      return fromRubric.map((kf) => ({
        label: kf.label,
        timeSec: kf.timeSec,
        url: resolveArtifactUrl(kf.url),
      }));
    }
    const fromTake = take?.keyframes ?? [];
    return fromTake.map((kf) => ({
      label: kf.label,
      timeSec: kf.timeSec,
      url: resolveArtifactUrl(kf.url || kf.path),
    }));
  }, [rubric?.keyframes, take?.keyframes]);

  // Resolve referenced Bible portraits (up to 3 for side-by-side anchor comparison)
  const referencedBibleAssets = useMemo(() => {
    if (ingredients.length === 0) return [];
    const byId = new Map(ingredients.map((i) => [i.id, i]));
    const picked = shot.referenceAssetIds
      .map((id) => byId.get(id))
      .filter((x): x is BridgeQueueIngredient => Boolean(x));
    const source = picked.length > 0 ? picked : ingredients;
    return source.slice(0, 3);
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
          ? `Gemini 3.8 Vision chấm ${res.audit.overallScore?.toFixed(1) ?? 'N/A'}/10`
          : 'Đã tách 3 khung hình thật + đo ffprobe & lưu bảng chấm Offline',
        description: res.audit.honestNotice,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Kiểm định 3-Frame Vision QA thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setAuditing(false);
    }
  };

  const handleApplyRecommendedTrim = async (): Promise<void> => {
    if (!take || !rubric) return;
    const recStart = rubric.recommendedTrimStartSec ?? 0;
    const recEnd = rubric.recommendedTrimEndSec ?? null;
    setApplyingTrim(true);
    try {
      const res = await api.trimTake(take.id, {
        trimStartSec: Math.max(0, recStart),
        trimEndSec: recEnd,
        autoWarpTrim: false,
      });
      await onRefresh();
      pushToast({
        tone: 'success',
        title: `Đã áp dụng Trim AI đề xuất (${res.trimmedDurationSec.toFixed(2)}s)`,
        description: 'FFmpeg đã trích lại last_frame.png sạch theo mốc cắt AI khuyến nghị.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Áp dụng Trim AI đề xuất thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setApplyingTrim(false);
    }
  };

  const handleApplySurgicalRetake = async (): Promise<void> => {
    if (!take) return;
    const cleaned = sanitizeFlowPrompt(retakePrompt);
    if (!cleaned) {
      pushToast({
        tone: 'warning',
        title: 'Hãy nhập Prompt sửa lỗi trước khi bắn lại sang Side-Panel',
      });
      return;
    }
    const negList = negativeAdditionsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    setApplyingRetake(true);
    try {
      await api.applyTakeRetake(take.id, {
        patchedPrompt: cleaned,
        negativePromptAdditions: negList.length > 0 ? negList : undefined,
        reason: retakeReason.trim() || directorNotes.trim() || 'Surgical Retake từ 3-Frame Vision QA',
      });
      await onRefresh();
      pushToast({
        tone: 'success',
        title: `Đã cập nhật Prompt sửa lỗi cho ${shot.shotCode} & bắn sang Side-Panel!`,
        description:
          `Take v${take.takeNumber} đã đánh dấu loại; mở Chrome Side-Panel trên flow.google để tạo Take v${take.takeNumber + 1} ngay.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Áp dụng Surgical Retake thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setApplyingRetake(false);
    }
  };

  if (!take) {
    return (
      <div className="rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/90 p-5 text-[15px] text-[#C2410C]">
        Chưa có clip Take nào để chạy Kiểm Định 3-Frame Vision QA cho <strong>{shot.shotCode}</strong>. Hãy nạp clip từ Google Flow hoặc chạy Test FFmpeg trước.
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
    <div className="space-y-5">
      {/* Header + Primary Audit Trigger */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
            <Eye className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-lg font-bold text-[#0F172A]">
                Kiểm Định 3 Khung Hình + Visual Bible &amp; Surgical Retake
              </h3>
              <span className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#0F172A]">
                Take v{take.takeNumber}
              </span>
            </div>
            <p className="mt-0.5 text-[14px] text-[#475569]">
              So sánh trực tiếp 3 khung hình thật (Đầu · Giữa · Cuối) với ảnh chân dung Visual Bible để phát hiện lệch mặt, lỗi trang phục và tự sửa Prompt.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={auditing}
          onClick={() => void handleRunVisionAudit()}
          className="btn-primary min-h-[42px] shrink-0 whitespace-nowrap px-4 py-2 text-[14.5px]"
        >
          {auditing ? (
            <RefreshCw className="h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="h-4 w-4" />
          )}
          <span>
            {auditing
              ? 'Đang trích 3 frame & kiểm định...'
              : geminiConfigured
                ? 'Chạy Gemini 3.8 Vision QA (3 Frame)'
                : 'Tách 3 Frame + Đo ffprobe & Lưu Chấm'}
          </span>
        </button>
      </div>

      {/* Honest Mode Banner: Live Vision vs Honest Dry-Run */}
      {isLiveVision && rubric ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#A7F3D0] bg-[#ECFDF5]/85 px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-[#047857]" />
            <div className="text-[14.5px]">
              <span className="font-bold text-[#047857]">
                LIVE GEMINI VISION · {rubric.modelUsed ?? 'gemini-3.8-flash'}
              </span>
              <span className="ml-2 text-[#0F172A]">
                Đã đối chiếu 3 khung hình thật với {rubric.bibleReferencesUsed ?? referencedBibleAssets.length} ảnh Visual Bible.
              </span>
            </div>
          </div>
          {rubric.overallScore !== null && (
            <span className="rounded-[8px] border border-[#A7F3D0] bg-white px-3.5 py-1 font-mono text-base font-bold text-[#047857] tabular-nums">
              Điểm tổng: {rubric.overallScore.toFixed(1)} / 10
            </span>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/95 px-4 py-3.5">
          <div className="flex items-start gap-2.5 text-[14.5px] leading-snug text-[#C2410C]">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#EA580C]" />
            <span>
              <strong>Đang ở chế độ Kiểm Định Kỹ Thuật Offline</strong> — nhập{' '}
              <code className="rounded-[5px] border border-[#FED7AA] bg-white px-1.5 py-0.5 font-mono text-[13px] font-bold">
                GEMINI_API_KEY
              </code>{' '}
              tại <code className="font-mono font-bold">/settings</code> để chấm điểm khuôn mặt &amp; trang phục bằng Gemini 3.8 Vision. Hệ thống tuyệt đối không bịa điểm Vision giả.
            </span>
          </div>
          <button
            type="button"
            onClick={() => navigateTo('/settings')}
            className="btn-secondary min-h-[38px] shrink-0 px-3.5 py-1.5 text-[13.5px]"
          >
            <Settings className="h-4 w-4 text-[#EA580C]" />
            <span>Nhập Key tại /settings</span>
          </button>
        </div>
      )}

      {/* 3-Frame Strip (Đầu · Giữa · Cuối) + Referenced Bible Thumbnails */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="space-y-3 rounded-[12px] border border-[#E2E8F0] bg-white/95 p-4 xl:col-span-8">
          <div className="flex items-center justify-between gap-2">
            <span className="font-display text-[15.5px] font-bold text-[#0F172A]">
              Dải 3 Khung Hình Thực Tế (Đầu · Giữa · Cuối)
            </span>
            <span className="font-mono text-[13px] font-semibold text-[#475569]">
              FFmpeg -fps_mode vfr
            </span>
          </div>

          {threeKeyframes.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {threeKeyframes.map((kf) => (
                <div
                  key={`${kf.label}-${kf.timeSec}`}
                  className="overflow-hidden rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC]"
                >
                  <img
                    src={kf.url}
                    alt={`${KEYFRAME_LABEL_VI[kf.label]} @ ${kf.timeSec}s`}
                    className="h-36 w-full bg-[#0F172A] object-contain"
                  />
                  <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-white px-2.5 py-1.5 font-mono text-[13px] tabular-nums">
                    <span className="font-bold text-[#0F172A]">
                      {KEYFRAME_LABEL_VI[kf.label]}
                    </span>
                    <span className="font-semibold text-[#C2410C]">{kf.timeSec.toFixed(2)}s</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex h-36 flex-col items-center justify-center gap-2 rounded-[10px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-4 text-center text-[14.5px] text-[#475569]">
              <ImageIcon className="h-6 w-6 text-[#EA580C]" />
              <span>
                Bấm nút kiểm định phía trên để FFmpeg trích ngay 3 khung hình thật (Đầu · Giữa · Cuối) của Take v{take.takeNumber}.
              </span>
            </div>
          )}
        </div>

        <div className="space-y-3 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/65 p-4 xl:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-display text-[15.5px] font-bold text-[#C2410C]">
              Ảnh Chuẩn Visual Bible
            </span>
            <span className="font-mono text-[13px] font-semibold text-[#C2410C] tabular-nums">
              {referencedBibleAssets.length} ảnh gốc
            </span>
          </div>

          {referencedBibleAssets.length > 0 ? (
            <div className="space-y-2.5">
              {referencedBibleAssets.map((asset) => {
                const thumb = resolveArtifactUrl(asset.previewUrl);
                return (
                  <div
                    key={asset.id}
                    className="flex items-center gap-3 rounded-[10px] border border-[#FED7AA] bg-white p-2.5"
                  >
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={asset.name}
                        className="h-14 w-14 shrink-0 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] object-cover"
                      />
                    ) : (
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[8px] border border-dashed border-[#FDBA74] bg-[#FFF7ED] text-[#EA580C]">
                        <ImageIcon className="h-5 w-5" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-bold text-[#0F172A]">
                        {asset.name}
                      </div>
                      <div className="truncate font-mono text-[13px] text-[#475569]">
                        {asset.roleTag || asset.assetType}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex h-36 items-center justify-center rounded-[10px] border border-dashed border-[#FDBA74] bg-white/80 p-4 text-center text-[14px] text-[#C2410C]">
              Chưa có ảnh chân dung Visual Bible cho shot này. Tải ảnh tại /bible để neo nhận diện khuôn mặt.
            </div>
          )}
        </div>
      </div>

      {/* Real ffprobe Diagnostics Strip */}
      {rubric?.ffprobeMetrics && (
        <div className="grid grid-cols-2 gap-3 rounded-[12px] border border-[#BAE6FD] bg-[#F0F9FF]/75 p-4 font-mono tabular-nums sm:grid-cols-5">
          <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
            <span className="block text-[13px] font-semibold text-[#475569]">ĐỘ PHÂN GIẢI</span>
            <span className="mt-1 block text-[15px] font-bold text-[#047857]">
              {rubric.ffprobeMetrics.width}×{rubric.ffprobeMetrics.height}
            </span>
          </div>
          <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
            <span className="block text-[13px] font-semibold text-[#475569]">THỜI LƯỢNG</span>
            <span className="mt-1 block text-[15px] font-bold text-[#0369A1]">
              {rubric.ffprobeMetrics.durationSec.toFixed(2)}s
            </span>
          </div>
          <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
            <span className="block text-[13px] font-semibold text-[#475569]">FPS / CODEC</span>
            <span className="mt-1 block text-[15px] font-bold text-[#0F172A]">
              {rubric.ffprobeMetrics.fps.toFixed(1)} · {rubric.ffprobeMetrics.codec}
            </span>
          </div>
          <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
            <span className="block text-[13px] font-semibold text-[#475569]">AUDIO TRACK</span>
            <span
              className={`mt-1 block text-[15px] font-bold ${
                rubric.ffprobeMetrics.hasAudio ? 'text-[#047857]' : 'text-[#C2410C]'
              }`}
            >
              {rubric.ffprobeMetrics.hasAudio ? 'Có âm thanh' : 'Im lặng'}
            </span>
          </div>
          <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-3">
            <span className="block text-[13px] font-semibold text-[#475569]">DUNG LƯỢNG</span>
            <span className="mt-1 block text-[15px] font-bold text-[#0F172A]">
              {(rubric.ffprobeMetrics.fileSizeBytes / 1024).toFixed(1)} KB
            </span>
          </div>
        </div>
      )}

      {/* Live Vision 5-Axis Scores + Defects + AI Recommended Trim OR Honest Manual Sliders */}
      {isLiveVision && rubric ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {rubric.axes.map((ax) => {
              const score = ax.score ?? 0;
              const tone =
                score >= 8
                  ? 'border-[#A7F3D0] bg-[#ECFDF5]/60 text-[#047857]'
                  : score >= 6
                    ? 'border-[#FED7AA] bg-[#FFF7ED]/70 text-[#C2410C]'
                    : 'border-[#FECACA] bg-[#FEF2F2]/70 text-[#B91C1C]';
              return (
                <div
                  key={ax.key}
                  className="rounded-[12px] border border-[#E2E8F0] bg-white/95 p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14.5px] font-bold text-[#0F172A]">{ax.label}</span>
                    <span
                      className={`rounded-[6px] border px-2.5 py-0.5 font-mono text-[14px] font-bold tabular-nums ${tone}`}
                    >
                      {ax.score !== null ? `${ax.score.toFixed(1)} / 10` : 'N/A'}
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#FF5A1F] to-[#EA580C]"
                      style={{ width: `${Math.min(100, Math.max(0, score * 10))}%` }}
                    />
                  </div>
                  {ax.notes && (
                    <p className="mt-2 text-[13.5px] leading-snug text-[#475569]">{ax.notes}</p>
                  )}
                </div>
              );
            })}
          </div>

          {/* Structured Defects List */}
          {rubric.defects && rubric.defects.length > 0 && (
            <div className="space-y-2.5 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2]/70 p-4">
              <div className="flex items-center gap-2 font-display text-[15.5px] font-bold text-[#B91C1C]">
                <AlertTriangle className="h-5 w-5" />
                <span>Lỗi Phát Hiện Được ({rubric.defects.length})</span>
              </div>
              <div className="space-y-2">
                {rubric.defects.map((defect, idx) => {
                  const sev = SEVERITY_BADGE[defect.severity] ?? SEVERITY_BADGE.medium;
                  return (
                    <div
                      key={`${defect.axis}-${idx}`}
                      className="flex flex-wrap items-start justify-between gap-2 rounded-[9px] border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-[14px]"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-mono text-[13px] font-bold text-[#0F172A]">
                          [{defect.axis}]
                        </span>{' '}
                        <span className="text-[#0F172A]">{defect.description}</span>
                      </div>
                      <span
                        className={`shrink-0 rounded-[6px] border px-2 py-0.5 font-mono text-[13px] font-bold ${sev.className}`}
                      >
                        {sev.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* AI Recommended Warp Trim Banner */}
          {hasRecommendedTrim && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#BAE6FD] bg-[#F0F9FF]/90 p-4">
              <div className="text-[14.5px] text-[#0369A1]">
                <strong>Gemini Vision phát hiện lỗi ở mép clip:</strong> Khuyến nghị cắt giữ đoạn{' '}
                <code className="rounded-[6px] border border-[#BAE6FD] bg-white px-2 py-0.5 font-mono text-[13.5px] font-bold">
                  {(rubric.recommendedTrimStartSec ?? 0).toFixed(2)}s →{' '}
                  {(rubric.recommendedTrimEndSec ?? take.durationSec).toFixed(2)}s
                </code>
              </div>
              <button
                type="button"
                disabled={applyingTrim}
                onClick={() => void handleApplyRecommendedTrim()}
                className="btn-primary min-h-[40px] shrink-0 whitespace-nowrap px-4 py-1.5 text-[14px]"
              >
                <Scissors className="h-4 w-4" />
                <span>
                  {applyingTrim ? 'Đang cắt theo AI...' : 'Áp dụng Trim AI đề xuất'}
                </span>
              </button>
            </div>
          )}
        </div>
      ) : (
        /* Honest Offline Manual 5-Axis Rubric Sliders */
        <div className="space-y-3">
          <div className="flex items-center gap-2 font-display text-[15.5px] font-bold text-[#0F172A]">
            <Sliders className="h-4 w-4 text-[#EA580C]" />
            <span>Bảng Chấm Thủ Công 5 Trục Của Đạo Diễn (Offline)</span>
          </div>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            {AXIS_DEFINITIONS.map((axis) => (
              <div
                key={axis.key}
                className="rounded-[12px] border border-[#E2E8F0] bg-white/95 p-4"
              >
                <div className="flex items-center justify-between text-[14.5px]">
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
                    setManualScores((prev) => ({
                      ...prev,
                      [axis.key]: Number(e.target.value),
                    }))
                  }
                  className="range-orange mt-2.5 w-full"
                />
                <div className="mt-1.5 text-[13.5px] text-[#475569]">{axis.hint}</div>
              </div>
            ))}

            <div className="flex flex-col justify-between rounded-[12px] border border-[#E2E8F0] bg-white/95 p-4">
              <div>
                <label className="block text-[14.5px] font-bold text-[#0F172A]">
                  Ghi chú Đạo diễn
                </label>
                <textarea
                  rows={3}
                  value={directorNotes}
                  onChange={(e) => onDirectorNotesChange(e.target.value)}
                  placeholder="VD: Khuôn mặt khớp tốt, chỉ cần cắt 0.4s đuôi bị nhòe tay..."
                  className="input-control mt-2 w-full px-3 py-2 text-[14.5px]"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Surgical Retake Box (Available in BOTH Live Vision and Offline Director Mode!) */}
      <div className="space-y-3.5 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-display text-base font-bold text-[#C2410C]">
            <Wrench className="h-5 w-5 text-[#EA580C]" />
            <span>
              {isLiveVision && rubric?.retakeFixPrompt
                ? 'Surgical Retake Prompt (AI Đề Xuất Sửa Đúng Lỗi)'
                : 'Surgical Retake — Sửa Prompt & Bắn Lại Sang Chrome Side-Panel'}
            </span>
          </div>
          {retakeLeaks.length === 0 ? (
            <span className="chip-success font-mono">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Prompt sạch · 0 lỗi code</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setRetakePrompt(sanitizeFlowPrompt(retakePrompt))}
              className="chip-warning cursor-pointer font-mono hover:bg-[#FEF3C7]"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>Lọc {retakeLeaks.length} từ khóa code</span>
            </button>
          )}
        </div>

        <textarea
          rows={3}
          value={retakePrompt}
          onChange={(e) => setRetakePrompt(e.target.value)}
          placeholder="Nhập hoặc tinh chỉnh Prompt sửa lỗi để tạo Take mới trên Google Flow..."
          className="input-control w-full bg-white font-mono text-[14px] leading-relaxed"
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
              Bổ sung Negative Prompt (phân cách bằng dấu phẩy)
            </label>
            <input
              type="text"
              value={negativeAdditionsText}
              onChange={(e) => setNegativeAdditionsText(e.target.value)}
              placeholder="VD: extra fingers, warped logo, sudden wardrobe change"
              className="input-control w-full bg-white font-mono text-[13.5px]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
              Lý do loại Take v{take.takeNumber} (lưu vào lịch sử)
            </label>
            <input
              type="text"
              value={retakeReason}
              onChange={(e) => setRetakeReason(e.target.value)}
              placeholder="VD: Lệch màu áo khoác và thừa ngón tay ở giây cuối"
              className="input-control w-full bg-white text-[14px]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <span className="text-[13.5px] text-[#475569]">
            Bấm nút bên phải sẽ lưu Prompt mới, đánh dấu loại Take v{take.takeNumber} và tự đẩy SSE sang Chrome Side-Panel.
          </span>
          <button
            type="button"
            disabled={applyingRetake || !retakePrompt.trim()}
            onClick={() => void handleApplySurgicalRetake()}
            className="btn-primary min-h-[44px] shrink-0 whitespace-nowrap px-5 py-2 text-[14.5px]"
          >
            <Send className="h-4 w-4" />
            <span>
              {applyingRetake
                ? 'Đang cập nhật & bắn sang Side-Panel...'
                : 'Áp dụng Prompt Sửa Lỗi & Bắn Lại Sang Side-Panel'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
