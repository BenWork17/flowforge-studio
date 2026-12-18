import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  CheckCircle2,
  Copy,
  FolderSync,
  RefreshCw,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import type {
  AntigravityProductionMode,
  AntigravityPromptPackResponse,
} from '@shared/index';
import { api } from '@/lib/api';
import { useStudioStore } from '@/lib/store';

interface AntigravityBridgeModalProps {
  open: boolean;
  episodeId: string;
  episodeTitle?: string | null;
  onClose: () => void;
  onIngested: () => Promise<void> | void;
}

const MODE_OPTIONS: Array<{
  id: AntigravityProductionMode;
  label: string;
  desc: string;
}> = [
  {
    id: 'hybrid_anime_motion',
    label: 'Hybrid Anime & Motion',
    desc: 'Sinh ảnh Keyframe chuẩn nhân vật + FFmpeg camera motion mượt',
  },
  {
    id: 'storyboard_cinema',
    label: 'Storyboard Cinema',
    desc: 'Khung hình điện ảnh đồng nhất Visual Bible + Ken-Burns 30/60fps',
  },
  {
    id: 'code_60fps',
    label: 'Code Animation 60fps',
    desc: 'Dựng chuyển động 100% bằng Canvas2D / Three.js không lỗi chữ',
  },
];

export function AntigravityBridgeModal({
  open,
  episodeId,
  episodeTitle,
  onClose,
  onIngested,
}: AntigravityBridgeModalProps) {
  const pushToast = useStudioStore((s) => s.pushToast);
  const [mode, setMode] = useState<AntigravityProductionMode>('hybrid_anime_motion');
  const [targetModel, setTargetModel] = useState('Gemini 4 Neon (XHigh)');
  const [pack, setPack] = useState<AntigravityPromptPackResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [ingesting, setIngesting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadPack = useCallback(async () => {
    if (!episodeId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.getAntigravityPromptPack(episodeId, {
        mode,
        targetModel,
      });
      setPack(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tạo gói lệnh Antigravity.');
    } finally {
      setLoading(false);
    }
  }, [episodeId, mode, targetModel]);

  useEffect(() => {
    if (open && episodeId) {
      void loadPack();
    }
  }, [open, episodeId, loadPack]);

  if (!open) return null;

  const handleCopyPrompt = async () => {
    if (!pack?.masterPrompt) return;
    try {
      await navigator.clipboard.writeText(pack.masterPrompt);
      setCopied(true);
      pushToast({
        tone: 'success',
        title: 'Đã sao chép Gói Lệnh Antigravity!',
        description: `Dán trực tiếp vào Antigravity (${pack.targetModel}) để tạo video $0 tín dụng Flow.`,
      });
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      pushToast({
        tone: 'error',
        title: 'Không thể truy cập clipboard',
        description: 'Hãy bôi đen và copy trực tiếp từ khung Prompt bên dưới.',
      });
    }
  };

  const handleScanInbox = async () => {
    if (!episodeId) return;
    setIngesting(true);
    setErrorMsg(null);
    try {
      const res = await api.ingestAntigravityShots(episodeId, {
        scanInbox: true,
        approveImmediately: true,
        modelLabel: targetModel,
      });
      if (res.ingestedCount === 0) {
        pushToast({
          tone: 'info',
          title: 'Chưa thấy tệp .mp4 mới trong thư mục Antigravity',
          description: `Hãy dán gói lệnh cho Antigravity xuất file E01-SH01.mp4... vào ${res.inboxDir}`,
        });
      } else {
        pushToast({
          tone: 'success',
          title: `Đã nạp ${res.ingestedCount} clip từ Antigravity ($0 tín dụng Flow)!`,
          description: 'Các clip đã tự tách last_frame.png và sẵn sàng ghép MasterVideo.',
        });
        await onIngested();
        await loadPack();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Nạp video từ Antigravity thất bại.';
      setErrorMsg(msg);
      pushToast({ tone: 'error', title: 'Lỗi nạp video Antigravity', description: msg });
    } finally {
      setIngesting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0F172A]/45 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Antigravity Agent Bridge (Neon XHigh)"
    >
      <div className="glass-card flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden bg-white/95 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                <Sparkles className="h-3.5 w-3.5" />
                DỰ PHÒNG KHÔNG CẦN GOOGLE FLOW · $0 CREDIT
              </span>
              <span className="rounded-full border border-[#BAE6FD] bg-[#F0F9FF] px-2.5 py-0.5 font-mono text-[13px] font-semibold text-[#0369A1]">
                {targetModel}
              </span>
            </div>
            <h3 className="mt-1 truncate font-display text-lg font-bold text-[#0F172A]">
              Chạy Bằng Prompt Trong Antigravity — {pack?.episodeTitle || episodeTitle || episodeId}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost min-h-[38px] min-w-[38px] p-2"
            aria-label="Đóng cửa sổ Antigravity Bridge"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {errorMsg && (
            <div className="rounded-[11px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
              {errorMsg}
            </div>
          )}

          {/* Mode + Target Model Controls */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {MODE_OPTIONS.map((opt) => {
              const active = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMode(opt.id)}
                  className={`cursor-pointer rounded-[11px] border p-3 text-left transition-all ${
                    active
                      ? 'border-[#FF5A1F] bg-[#FFF7ED] shadow-sm'
                      : 'border-[#E2E8F0] bg-white hover:border-[#FDBA74]'
                  }`}
                >
                  <div className="font-display text-[14.5px] font-bold text-[#0F172A]">{opt.label}</div>
                  <p className="mt-1 text-[13px] leading-snug text-[#475569]">{opt.desc}</p>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <label className="min-w-[240px] flex-1 space-y-1">
              <span className="text-[13.5px] font-semibold text-[#334155]">Model mục tiêu trong Antigravity</span>
              <input
                type="text"
                value={targetModel}
                onChange={(e) => setTargetModel(e.target.value)}
                onBlur={() => void loadPack()}
                className="input-control min-h-[40px] w-full bg-white text-sm"
                placeholder="Gemini 4 Neon (XHigh)"
              />
            </label>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadPack()}
              className="btn-secondary min-h-[40px] px-3.5 py-2 text-[13.5px]"
            >
              <RefreshCw className={`h-4 w-4 text-[#EA580C] ${loading ? 'animate-spin' : ''}`} />
              <span>Làm mới gói lệnh</span>
            </button>
          </div>

          {/* Inbox Path & Shot Status */}
          {pack && (
            <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-[13.5px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-[#0F172A]">
                  <Terminal className="h-4 w-4 text-[#EA580C]" />
                  <span>Thư mục Antigravity Inbox:</span>
                  <code className="rounded bg-white px-2 py-0.5 font-mono text-[13px] text-[#C2410C]">
                    {pack.inboxDir}
                  </code>
                </div>
                <span className="font-mono text-[13px] font-bold text-[#047857]">
                  {pack.shotSpecs.filter((s) => s.hasTake).length}/{pack.shotSpecs.length} cảnh đã có clip ·{' '}
                  {pack.inboxMp4Count} MP4 trong inbox
                </span>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {pack.shotSpecs.map((sh) => (
                  <span
                    key={sh.shotId}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[13px] font-semibold ${
                      sh.hasTake
                        ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                        : 'border-[#E2E8F0] bg-white text-[#475569]'
                    }`}
                  >
                    {sh.hasTake && <CheckCircle2 className="h-3.5 w-3.5" />}
                    {sh.shotCode} ({sh.durationSec}s)
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Master Prompt Preview */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[14px] font-bold text-[#0F172A]">
                Prompt Tổng Chuẩn Hóa (Đã nhúng đủ đường dẫn ảnh nhân vật &amp; API tự nạp)
              </span>
              <button
                type="button"
                disabled={!pack}
                onClick={() => void handleCopyPrompt()}
                className="btn-primary min-h-[38px] px-4 py-1.5 text-[13.5px] font-bold"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                <span>{copied ? 'Đã Copy Gói Lệnh!' : 'Copy Prompt Cho Antigravity'}</span>
              </button>
            </div>
            <textarea
              readOnly
              rows={12}
              value={loading ? 'Đang đóng gói Visual Bible, danh sách cảnh và lệnh API...' : pack?.masterPrompt ?? ''}
              className="input-control w-full resize-y bg-[#FFFDFB] font-mono text-[13px] leading-relaxed text-[#1E293B]"
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5">
          <div className="text-[13px] text-[#475569]">
            Bước 1: Copy dán vào Antigravity ({targetModel}) → Bước 2: Bấm <strong>Quét &amp; Nạp Video</strong> để ghép MasterVideo.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onClose} className="btn-ghost min-h-[40px] px-4 py-2 text-sm">
              Đóng
            </button>
            <button
              type="button"
              disabled={ingesting || loading}
              onClick={() => void handleScanInbox()}
              className="btn-primary min-h-[40px] px-4 py-2 text-sm font-bold"
            >
              {ingesting ? <RefreshCw className="h-4 w-4 animate-spin" /> : <FolderSync className="h-4 w-4" />}
              <span>{ingesting ? 'Đang nạp clip...' : 'Quét & Nạp Video Từ Antigravity'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
