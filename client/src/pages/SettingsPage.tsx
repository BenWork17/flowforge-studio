import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FolderCheck,
  FolderSearch,
  KeyRound,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sliders,
  Trash2,
  Unlink,
  Webhook,
} from 'lucide-react';
import type { ExecutionMode, MaskedSettingsResponse } from '@shared/index';
import { PRICING_2026 } from '@shared/index';
import { api } from '@/lib/api';
import { useStudioStore } from '@/lib/store';

export function SettingsPage(): React.ReactElement {
  const health = useStudioStore((s) => s.health);
  const storeSettings = useStudioStore((s) => s.settings);
  const extensionStatus = useStudioStore((s) => s.extensionStatus);
  const refreshSystemStatus = useStudioStore((s) => s.refreshSystemStatus);
  const refreshExtensionStatus = useStudioStore((s) => s.refreshExtensionStatus);
  const bootstrap = useStudioStore((s) => s.bootstrap);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [settings, setSettings] = useState<MaskedSettingsResponse | null>(storeSettings);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingDownloadsDir, setSavingDownloadsDir] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [clearingDemo, setClearingDemo] = useState(false);
  const [confirmClearDemo, setConfirmClearDemo] = useState(false);

  // Chrome MV3 Side-Panel Extension Pairing & Downloads Allowlist state
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [revealingToken, setRevealingToken] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [unpairingExt, setUnpairingExt] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedExtPath, setCopiedExtPath] = useState(false);
  const [allowedDownloadsDir, setAllowedDownloadsDir] = useState('');

  // Separate Track A & Track B credential draft inputs (write-only, never prefilled with real secrets)
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [vertexApiKey, setVertexApiKey] = useState('');
  const [vertexProjectId, setVertexProjectId] = useState('');
  const [vertexLocation, setVertexLocation] = useState('us-central1');
  const [youtubeAccessToken, setYoutubeAccessToken] = useState('');
  const [tiktokAccessToken, setTiktokAccessToken] = useState('');
  const [igAccessToken, setIgAccessToken] = useState('');
  const [postizWebhookUrl, setPostizWebhookUrl] = useState('');
  const [n8nWebhookUrl, setN8nWebhookUrl] = useState('');
  const [maxConcurrency, setMaxConcurrency] = useState(4);
  const [vnWatermarkStrictMode, setVnWatermarkStrictMode] = useState(true);
  const [defaultExecutionMode, setDefaultExecutionMode] =
    useState<ExecutionMode>('hybrid_flow_bridge');

  const extConnected = Boolean(
    (extensionStatus?.connected && !extensionStatus?.stale) || settings?.extensionConnected,
  );
  const pairedExtensionId =
    extensionStatus?.pairedExtensionId ?? settings?.pairedExtensionId ?? null;
  const maskedPairingToken =
    extensionStatus?.extensionPairingTokenMasked ??
    settings?.extensionPairingTokenMasked ??
    '••••••••';
  const lastSeenAt = extensionStatus?.lastSeenAt ?? settings?.extensionLastSeenAt ?? null;

  const loadData = async (): Promise<void> => {
    setLoading(true);
    try {
      const [cfg] = await Promise.all([
        api.getSettings(),
        refreshSystemStatus(),
        refreshExtensionStatus(),
      ]);
      setSettings(cfg);
      setAllowedDownloadsDir(cfg.allowedDownloadsDir || '');
      setVertexProjectId(cfg.vertexProjectId || '');
      setVertexLocation(cfg.vertexLocation || 'us-central1');
      setPostizWebhookUrl(cfg.postizWebhookUrl || '');
      setN8nWebhookUrl(cfg.n8nWebhookUrl || '');
      setMaxConcurrency(cfg.maxConcurrency || 4);
      setVnWatermarkStrictMode(cfg.vnWatermarkStrictMode);
      setDefaultExecutionMode(cfg.defaultExecutionMode);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không thể tải cấu hình hệ thống',
        description: err instanceof Error ? err.message : 'Lỗi kết nối API /api/settings',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRevealToken = async (): Promise<void> => {
    if (revealedToken) {
      setRevealedToken(null);
      return;
    }
    setRevealingToken(true);
    try {
      const res = await api.revealExtensionToken();
      setRevealedToken(res.token);
      pushToast({
        tone: 'info',
        title: 'Đã hiện Pairing Token 256-bit',
        description: 'Dán token này vào Side Panel của FlowForge Companion trên Chrome.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Không thể hiện Pairing Token',
        description: err instanceof Error ? err.message : 'Chỉ cho phép truy cập từ localhost.',
      });
    } finally {
      setRevealingToken(false);
    }
  };

  const handleCopyToken = async (): Promise<void> => {
    if (!revealedToken) return;
    await navigator.clipboard.writeText(revealedToken);
    setCopiedToken(true);
    pushToast({ tone: 'success', title: 'Đã sao chép Pairing Token vào clipboard' });
    window.setTimeout(() => setCopiedToken(false), 1800);
  };

  const handleRotateToken = async (): Promise<void> => {
    setRotatingToken(true);
    try {
      const res = await api.rotateExtensionToken();
      setRevealedToken(res.token);
      await Promise.all([loadData(), refreshExtensionStatus()]);
      pushToast({
        tone: 'warning',
        title: 'Đã xoay vòng Pairing Token & hủy phiên ghép nối cũ',
        description: 'Hãy sao chép token mới và dán lại vào Chrome Side-Panel Extension.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Xoay vòng Token thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setRotatingToken(false);
    }
  };

  const handleUnpairExtension = async (): Promise<void> => {
    setUnpairingExt(true);
    try {
      await api.unpairExtension();
      await Promise.all([loadData(), refreshExtensionStatus()]);
      pushToast({
        tone: 'info',
        title: 'Đã hủy ghép nối Chrome Extension',
        description: 'Extension ID đã được gỡ ghim — bạn có thể ghép nối lại bất kỳ lúc nào.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Hủy ghép nối Extension thất bại',
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setUnpairingExt(false);
    }
  };

  const handleSaveDownloadsDir = async (): Promise<void> => {
    setSavingDownloadsDir(true);
    try {
      const updated = await api.updateSettings({
        allowedDownloadsDir: allowedDownloadsDir.trim(),
      });
      setSettings(updated);
      setAllowedDownloadsDir(updated.allowedDownloadsDir || '');
      await Promise.all([refreshSystemStatus(), refreshExtensionStatus()]);
      pushToast({
        tone: 'success',
        title: 'Đã cập nhật thư mục Downloads cấp phép',
        description: `Auto-Ingest và quét thư mục hiện cho phép trong: ${updated.allowedDownloadsDir || allowedDownloadsDir}`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Cập nhật thư mục Downloads thất bại',
        description:
          err instanceof Error
            ? err.message
            : 'Không được chọn ổ gốc (C:\\) hoặc thư mục user root vì lý do bảo mật.',
      });
    } finally {
      setSavingDownloadsDir(false);
    }
  };

  const handleSave = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...(geminiApiKey.trim() ? { geminiApiKey: geminiApiKey.trim() } : {}),
        ...(vertexApiKey.trim() ? { vertexApiKey: vertexApiKey.trim() } : {}),
        vertexProjectId: vertexProjectId.trim(),
        vertexLocation: vertexLocation.trim() || 'us-central1',
        ...(youtubeAccessToken.trim() ? { youtubeAccessToken: youtubeAccessToken.trim() } : {}),
        ...(tiktokAccessToken.trim() ? { tiktokAccessToken: tiktokAccessToken.trim() } : {}),
        ...(igAccessToken.trim() ? { igAccessToken: igAccessToken.trim() } : {}),
        postizWebhookUrl: postizWebhookUrl.trim(),
        n8nWebhookUrl: n8nWebhookUrl.trim(),
        maxConcurrency,
        vnWatermarkStrictMode,
        defaultExecutionMode,
        ...(allowedDownloadsDir.trim() ? { allowedDownloadsDir: allowedDownloadsDir.trim() } : {}),
      };
      const updated = await api.updateSettings(payload);
      setSettings(updated);
      setAllowedDownloadsDir(updated.allowedDownloadsDir || allowedDownloadsDir);
      setGeminiApiKey('');
      setVertexApiKey('');
      setYoutubeAccessToken('');
      setTiktokAccessToken('');
      setIgAccessToken('');
      await Promise.all([refreshSystemStatus(), refreshExtensionStatus()]);
      pushToast({
        tone: 'success',
        title: 'Đã lưu cấu hình cục bộ an toàn',
        description: 'Bí mật lưu riêng tại data/secrets.local.json và luôn được che (masked) khi trả về UI.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Lưu cài đặt thất bại',
        description: err instanceof Error ? err.message : 'Vui lòng kiểm tra dữ liệu nhập.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleResetSeed = async (): Promise<void> => {
    setResetting(true);
    try {
      await api.resetAndReseed();
      await bootstrap();
      await loadData();
      setConfirmReset(false);
      pushToast({
        tone: 'success',
        title: 'Đã đặt lại & nạp lại dữ liệu mẫu',
        description: 'Khôi phục 6 Case Blueprints, 2 kênh mẫu (Sài Gòn 2099 & Sử Việt Điện Ảnh) và 3 workflow.',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Reset dữ liệu thất bại',
        description: err instanceof Error ? err.message : 'Không thể gọi /api/settings/reset-seed.',
      });
    } finally {
      setResetting(false);
    }
  };

  const handleClearDemo = async (): Promise<void> => {
    setClearingDemo(true);
    try {
      const res = await api.clearDemoData();
      await bootstrap();
      await loadData();
      setConfirmClearDemo(false);
      pushToast({
        tone: 'success',
        title: 'Đã dọn sạch dữ liệu mẫu (Workspace trống)',
        description:
          res.message ||
          `Đã xóa ${res.deletedChannels} kênh mẫu & ${res.deletedWorkflows} workflow mẫu. Giữ nguyên dự án của bạn và API key.`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Dọn dữ liệu mẫu thất bại',
        description: err instanceof Error ? err.message : 'Không thể gọi /api/settings/clear-demo.',
      });
    } finally {
      setClearingDemo(false);
    }
  };

  return (
    <div className="w-full space-y-6 font-sans text-[#0F172A]">
      {/* TOP PRIMARY SECTION: Chrome MV3 Side-Panel Extension Pairing & Downloads Allowlist */}
      <section className="border-beam p-6">
        <div className="relative z-[2] space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
            <div className="flex items-start gap-3.5">
              <div
                className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] border ${
                  extConnected
                    ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                    : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                }`}
              >
                <Puzzle className="h-6 w-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="rounded-[6px] border border-[#EA580C] bg-[#FF5A1F] px-2.5 py-0.5 font-mono text-[13px] font-bold text-white">
                    MẶC ĐỊNH · GOOGLE FLOW-FIRST
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-0.5 font-mono text-[13px] font-bold ${
                      extConnected
                        ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                        : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        extConnected
                          ? 'pulse-dot-green bg-[#10B981]'
                          : 'pulse-dot-orange bg-[#FF5A1F]'
                      }`}
                    />
                    {extConnected ? 'ĐÃ GHÉP NỐI' : 'CHƯA KẾT NỐI'}
                  </span>
                </div>
                <h2 className="mt-1.5 font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A] xl:text-[1.35rem]">
                  Ghép Nối Chrome Side-Panel Extension &amp; Thư Mục Downloads Cấp Phép
                </h2>
                <p className="mt-0.5 text-[15px] text-[#475569]">
                  Kết nối trực tiếp với Google Flow (<code className="font-mono font-semibold text-[#C2410C]">flow.google</code>) bằng Token 256-bit cục bộ — không cần API key để sản xuất bằng Google Flow Credits.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadData()}
              className="btn-secondary min-h-[40px] shrink-0 px-3.5 py-2 text-sm"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              <span>Kiểm tra trạng thái</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            {/* Left 7 cols: Pairing Token Controls & Downloads Allowlist */}
            <div className="space-y-4 xl:col-span-7">
              {/* Token Card */}
              <div className="rounded-[12px] border border-[#E2E8F0] bg-white/92 p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[15px] font-bold text-[#0F172A]">
                      Extension Pairing Token (X-FlowForge-Ext-Token)
                    </div>
                    <div className="mt-0.5 text-[13.5px] text-[#475569]">
                      Token luôn được ẩn khi tải trang — chỉ hiển thị theo yêu cầu localhost.
                    </div>
                  </div>
                  {pairedExtensionId ? (
                    <span className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 font-mono text-[13px] font-bold text-[#047857]">
                      Pinned ID: {pairedExtensionId}
                    </span>
                  ) : (
                    <span className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 font-mono text-[13px] font-semibold text-[#64748B]">
                      Chưa ghim Extension ID
                    </span>
                  )}
                </div>

                {/* Masked or Revealed Token Value */}
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="min-w-0 flex-1 overflow-x-auto rounded-[9px] border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 font-mono text-sm font-bold text-[#0F172A]">
                    {revealedToken ?? maskedPairingToken}
                  </div>
                  {revealedToken && (
                    <button
                      type="button"
                      onClick={() => void handleCopyToken()}
                      className="btn-primary min-h-[42px] shrink-0 px-3.5 py-2 text-sm"
                    >
                      {copiedToken ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                      <span>{copiedToken ? 'Đã Copy' : 'Copy Token'}</span>
                    </button>
                  )}
                </div>

                {/* Reveal / Rotate / Unpair Action Row */}
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={revealingToken}
                    onClick={() => void handleRevealToken()}
                    className="btn-primary min-h-[40px] px-4 py-2 text-sm"
                  >
                    {revealedToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    <span>
                      {revealingToken
                        ? 'Đang lấy Token...'
                        : revealedToken
                          ? 'Ẩn Token'
                          : 'Hiện Token (Reveal)'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={rotatingToken}
                    onClick={() => void handleRotateToken()}
                    className="btn-secondary min-h-[40px] px-4 py-2 text-sm"
                  >
                    <RefreshCw className={`h-4 w-4 text-[#EA580C] ${rotatingToken ? 'animate-spin' : ''}`} />
                    <span>{rotatingToken ? 'Đang xoay vòng...' : 'Xoay vòng Token (Rotate)'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={unpairingExt || !pairedExtensionId}
                    onClick={() => void handleUnpairExtension()}
                    className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2 text-sm font-semibold text-[#B91C1C] transition-colors hover:bg-[#FEE2E2] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Unlink className="h-4 w-4" />
                    <span>
                      {unpairingExt ? 'Đang hủy ghép nối...' : 'Hủy ghép nối Extension (Unpair)'}
                    </span>
                  </button>
                </div>

                {lastSeenAt && (
                  <div className="font-mono text-[13px] text-[#475569]">
                    Heartbeat gần nhất: {new Date(lastSeenAt).toLocaleString('vi-VN')}
                  </div>
                )}
              </div>

              {/* Allowed Downloads Folder Card */}
              <div className="rounded-[12px] border border-[#E2E8F0] bg-white/92 p-4 space-y-3">
                <div className="flex items-center gap-2 text-[15px] font-bold text-[#0F172A]">
                  <FolderCheck className="h-5 w-5 text-[#10B981]" />
                  <span>Thư mục Downloads được cấp phép (Allowed Downloads Dir)</span>
                </div>
                <p className="text-[14px] leading-relaxed text-[#475569]">
                  Khi Chrome Extension bắt clip <code className="font-mono font-semibold text-[#0F172A]">.mp4</code> tải từ Google Flow (hoặc khi quét thư mục tại <code className="font-mono font-semibold text-[#C2410C]">/bridge</code>), server chỉ đọc tệp bên trong thư mục này (từ chối ổ đĩa gốc hoặc thư mục user root để chống lộ tệp).
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    type="text"
                    value={allowedDownloadsDir}
                    onChange={(e) => setAllowedDownloadsDir(e.target.value)}
                    placeholder="C:\\Users\\ACER\\Downloads"
                    className="input-control min-h-[42px] min-w-0 flex-1 font-mono text-sm"
                  />
                  <button
                    type="button"
                    disabled={savingDownloadsDir || !allowedDownloadsDir.trim()}
                    onClick={() => void handleSaveDownloadsDir()}
                    className="btn-secondary min-h-[42px] shrink-0 px-4 py-2 text-sm"
                  >
                    <Save className="h-4 w-4 text-[#EA580C]" />
                    <span>{savingDownloadsDir ? 'Đang lưu...' : 'Lưu thư mục'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Right 5 cols: Quick 3-Step Load Unpacked Guide */}
            <div className="flex flex-col justify-between rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/85 p-5 xl:col-span-5">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-[1.125rem] font-bold text-[#C2410C]">
                    Cài nhanh Chrome Extension (3 bước · 30 giây)
                  </h3>
                  <span className="rounded-[6px] border border-[#FED7AA] bg-white px-2 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                    MV3 · ToS-Safe
                  </span>
                </div>

                <ol className="space-y-3 text-[14.5px] leading-relaxed text-[#0F172A]">
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#FF5A1F] font-mono text-[13px] font-bold text-white">
                      1
                    </span>
                    <span>
                      Mở <code className="rounded-[5px] border border-[#FED7AA] bg-white px-1.5 py-0.5 font-mono text-[13.5px] font-semibold text-[#C2410C]">chrome://extensions</code> trên Chrome/Edge và bật <strong>Developer mode</strong>.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#FF5A1F] font-mono text-[13px] font-bold text-white">
                      2
                    </span>
                    <div className="min-w-0 flex-1">
                      <span>
                        Bấm <strong>Load unpacked</strong> → chọn thư mục tiện ích:
                      </span>
                      <div className="mt-1.5 flex items-center gap-2">
                        <code className="min-w-0 flex-1 truncate rounded-[6px] border border-[#FED7AA] bg-white px-2.5 py-1.5 font-mono text-[13.5px] font-bold text-[#0F172A]">
                          d:\google-flow\extension
                        </code>
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText('d:\\google-flow\\extension');
                            setCopiedExtPath(true);
                            pushToast({ tone: 'success', title: 'Đã copy đường dẫn d:\\google-flow\\extension' });
                            window.setTimeout(() => setCopiedExtPath(false), 1600);
                          }}
                          className="btn-secondary min-h-[36px] shrink-0 px-2.5 py-1 text-[13px]"
                        >
                          {copiedExtPath ? <Check className="h-3.5 w-3.5 text-[#10B981]" /> : <Copy className="h-3.5 w-3.5" />}
                          <span>{copiedExtPath ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                    </div>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#FF5A1F] font-mono text-[13px] font-bold text-white">
                      3
                    </span>
                    <span>
                      Mở <strong>Google Flow</strong>, bật Side Panel của <strong>FlowForge Companion</strong> và dán <strong>Pairing Token</strong> (bấm <em>Hiện Token</em> bên trái) để đồng bộ hàng đợi trực tiếp.
                    </span>
                  </li>
                </ol>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 border-t border-[#FED7AA] pt-4">
                <span className="text-[13.5px] font-semibold text-[#047857]">
                  ✓ Không auto-click · Không đọc cookie
                </span>
                <a
                  href="https://flow.google/"
                  target="_blank"
                  rel="noreferrer"
                  className="btn-primary min-h-[40px] px-4 py-2 text-sm"
                >
                  <span>Mở flow.google</span>
                  <ExternalLink className="h-4 w-4" />
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4-Column System Diagnostics KPI Strip */}
      <section className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
        <div className="glass-card p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-[15px] font-bold text-[#0F172A]">
              <Cpu className="h-5 w-5 text-[#0EA5E9]" /> FFmpeg Local
            </span>
            <span
              className={`rounded-[6px] border px-2.5 py-0.5 font-mono text-[13px] font-bold ${
                health?.ffmpegAvailable
                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                  : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
              }`}
            >
              {health?.ffmpegAvailable ? 'SẴN SÀNG' : 'THIẾU'}
            </span>
          </div>
          <div className="mt-3 truncate font-mono text-[15px] font-bold text-[#0F172A]">
            {health?.ffmpegVersion ?? 'Chưa phát hiện phiên bản'}
          </div>
          <div className="mt-1.5 text-[14px] text-[#475569]">
            Dùng execFile an toàn (không shell interpolation)
          </div>
        </div>

        <div className="glass-card p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-[15px] font-bold text-[#0F172A]">
              <Database className="h-5 w-5 text-[#EA580C]" /> SQLite Built-in
            </span>
            <span
              className={`rounded-[6px] border px-2.5 py-0.5 font-mono text-[13px] font-bold ${
                health?.sqliteWalMode
                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                  : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
              }`}
            >
              {health?.sqliteWalMode ? 'WAL BẬT' : 'CHỜ KIỂM TRA'}
            </span>
          </div>
          <div className="mt-3 font-mono text-[15px] font-bold text-[#0F172A]">
            Node {health?.nodeVersion ?? 'v24+'} · node:sqlite
          </div>
          <div className="mt-1.5 text-[14px] text-[#475569]">
            Checkpoint DAG bền vững qua khởi động lại server
          </div>
        </div>

        <div className="glass-card p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-[15px] font-bold text-[#0F172A]">
              <FolderSearch className="h-5 w-5 text-[#EA580C]" /> Watch-Folder Inbox
            </span>
            <span className="rounded-[6px] border border-[#BAE6FD] bg-[#F0F9FF] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#0369A1]">
              750ms DEBOUNCE
            </span>
          </div>
          <div
            className="mt-3 truncate font-mono text-[15px] font-bold text-[#0F172A]"
            title={settings?.watchFolderPath}
          >
            {settings?.watchFolderPath ?? health?.watchFolderPath ?? 'data/flow-inbox'}
          </div>
          <div className="mt-1.5 text-[14px] text-[#475569]">
            Lọc tệp tải dở .crdownload / .part / .tmp
          </div>
        </div>

        <div className="glass-card p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-[15px] font-bold text-[#0F172A]">
              <ShieldCheck className="h-5 w-5 text-[#10B981]" /> Bảo mật Secret
            </span>
            <button
              type="button"
              onClick={() => void loadData()}
              className="btn-secondary min-h-[36px] px-2.5 py-1.5"
              title="Làm mới chẩn đoán"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <div className="mt-3 font-mono text-[15px] font-bold text-[#0F172A]">data/secrets.local.json</div>
          <div className="mt-1.5 text-[14px] text-[#475569]">
            Đã .gitignore tuyệt đối · Chỉ hiển thị chuỗi mask
          </div>
        </div>
      </section>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Advanced Optional Official API Fallback Header Banner */}
        <div className="glass-card border-l-4 border-l-[#0EA5E9] p-5">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-[6px] border border-[#BAE6FD] bg-[#F0F9FF] px-2.5 py-0.5 font-mono text-[13px] font-bold text-[#0369A1]">
                  TÙY CHỌN NÂNG CAO · OFFICIAL API FALLBACK
                </span>
                <h2 className="font-display text-[1.15rem] font-bold text-[#0F172A]">
                  Tùy chọn nâng cao (Official API Fallback — xuất sạch visible watermark tại VN &amp; chấm Vision QA)
                </h2>
              </div>
              <p className="text-[14.5px] leading-relaxed text-[#475569]">
                Không bắt buộc khi chạy mặc định qua Google Flow Extension. Chỉ cần nhập khi bạn muốn xuất video thương mại sạch visible watermark tại Việt Nam, mở khóa Gemini Vision QA tự động hoặc phân tích YouTube URL (#14). Lưu ý T12/2026: toàn bộ{' '}
                <code className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-1.5 py-0.5 font-mono text-[13px] font-semibold text-[#C2410C]">
                  veo-3.1-*-preview
                </code>{' '}
                trên AI Studio đã ngừng từ 22/10/2026 — nên Đường A (AI Studio) và Đường B (Vertex AI GA) được tách bạch hoàn toàn.
              </p>
            </div>
          </div>
        </div>

        {/* 2-Column Track A & Track B Side-by-Side (Advanced Official API Fallback) */}
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          {/* Path A: AI Studio */}
          <div className="glass-card p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] font-mono text-base font-bold text-[#0369A1]">
                  A
                </span>
                <div>
                  <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A]">
                    Fallback A — Google AI Studio (GEMINI_API_KEY)
                  </h2>
                  <p className="mt-0.5 text-[14.5px] text-[#475569]">
                    Tùy chọn: Omni 1.2 Flash sạch watermark VN, Standalone Upscaling, Nano Banana, Vision QA &amp; YT #14
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 rounded-[6px] border px-3 py-1 font-mono text-[13px] font-bold ${
                  settings?.geminiApiConfigured
                    ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                    : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]'
                }`}
              >
                {settings?.geminiApiConfigured ? 'CONFIGURED' : 'TÙY CHỌN'}
              </span>
            </div>

            <div className="mt-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#E2E8F0] bg-white/85 px-4 py-3 text-[15px]">
                <span className="font-medium text-[#475569]">Trạng thái GEMINI_API_KEY hiện tại</span>
                <span className="font-mono text-sm font-bold text-[#0369A1]">
                  {settings?.geminiApiConfigured
                    ? settings.geminiApiKeyMasked ?? '••••••'
                    : 'Chưa nhập (chạy Dry-Run)'}
                </span>
              </div>

              <div>
                <label className="mb-2 block text-[15px] font-semibold text-[#0F172A]">
                  Cập nhật GEMINI_API_KEY mới (để trống nếu giữ nguyên)
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-[#475569]" />
                  <input
                    type="password"
                    value={geminiApiKey}
                    onChange={(e) => setGeminiApiKey(e.target.value)}
                    placeholder="AIzaSy... (Paid Tier AI Studio)"
                    autoComplete="off"
                    className="input-control min-h-[44px] w-full py-2.5 pr-4 pl-10 font-mono text-[15px]"
                  />
                </div>
              </div>

              <div className="rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED]/85 p-4 text-[14.5px] leading-relaxed text-[#475569]">
                <div className="font-bold text-[#0F172A]">Model &amp; Hạn mức Đường A:</div>
                <ul className="mt-2 list-disc space-y-1.5 pl-5">
                  <li>
                    <code className="rounded-[6px] border border-[#FED7AA] bg-white px-2 py-0.5 font-mono text-[13.5px] font-semibold text-[#C2410C]">
                      gemini-omni-1.2-flash
                    </code>{' '}
                    qua Interactions API (tối đa 6 ảnh ref, 360p{' '}
                    <span className="font-mono font-semibold text-[#0F172A] tabular-nums">$0.023/s</span> → 4K{' '}
                    <span className="font-mono font-semibold text-[#0F172A] tabular-nums">$0.209/s</span>)
                  </li>
                  <li>
                    <code className="rounded-[6px] border border-[#FED7AA] bg-white px-2 py-0.5 font-mono text-[13.5px] font-semibold text-[#C2410C]">
                      gemini-3.8-flash
                    </code>{' '}
                    (fallback <code className="font-mono text-[13px]">gemini-3.5-flash-lite</code>) cho{' '}
                    <strong>AI Tạo Phim (/autopilot)</strong>, viết kịch bản, Vision Continuity QA (<span className="font-mono font-semibold text-[#0F172A]">/bridge</span>) và phân tích YouTube URL (<span className="font-mono font-semibold text-[#0F172A]">#14</span>)
                  </li>
                </ul>
              </div>
            </div>
          </div>

          {/* Path B: Vertex AI GA */}
          <div className="glass-card p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#A7F3D0] bg-[#ECFDF5] font-mono text-base font-bold text-[#047857]">
                  B
                </span>
                <div>
                  <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A]">
                    Fallback B — Vertex AI GA (VERTEX_API_KEY)
                  </h2>
                  <p className="mt-0.5 text-[14.5px] text-[#475569]">
                    Tùy chọn: Veo 3.1 Lite / Fast / Standard GA xuất thương mại sạch visible watermark tại Việt Nam
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 rounded-[6px] border px-3 py-1 font-mono text-[13px] font-bold ${
                  settings?.vertexApiConfigured
                    ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                    : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]'
                }`}
              >
                {settings?.vertexApiConfigured ? 'CONFIGURED' : 'TÙY CHỌN'}
              </span>
            </div>

            <div className="mt-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#E2E8F0] bg-white/85 px-4 py-3 text-[15px]">
                <span className="font-medium text-[#475569]">Trạng thái VERTEX_API_KEY hiện tại</span>
                <span className="font-mono text-sm font-bold text-[#047857]">
                  {settings?.vertexApiConfigured
                    ? settings.vertexApiKeyMasked ?? '••••••'
                    : 'Chưa nhập (chạy Dry-Run)'}
                </span>
              </div>

              <div>
                <label className="mb-2 block text-[15px] font-semibold text-[#0F172A]">
                  Cập nhật VERTEX_API_KEY (Express Mode) mới
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-[#475569]" />
                  <input
                    type="password"
                    value={vertexApiKey}
                    onChange={(e) => setVertexApiKey(e.target.value)}
                    placeholder="AQ.Ab8RN... hoặc Vertex Express API key"
                    autoComplete="off"
                    className="input-control min-h-[44px] w-full py-2.5 pr-4 pl-10 font-mono text-[15px]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-2 block text-[15px] font-semibold text-[#0F172A]">
                    GCP Project ID (ADC / Enterprise)
                  </label>
                  <input
                    type="text"
                    value={vertexProjectId}
                    onChange={(e) => setVertexProjectId(e.target.value)}
                    placeholder="vd: flowforge-prod-vn"
                    className="input-control min-h-[44px] w-full px-3.5 py-2.5 font-mono text-[15px]"
                  />
                </div>
                <div>
                  <label className="mb-2 block text-[15px] font-semibold text-[#0F172A]">
                    Vertex Region
                  </label>
                  <select
                    value={vertexLocation}
                    onChange={(e) => setVertexLocation(e.target.value)}
                    className="input-control min-h-[44px] w-full px-3.5 py-2.5 font-mono text-[15px]"
                  >
                    <option value="us-central1">us-central1 (GA)</option>
                    <option value="asia-southeast1">asia-southeast1 (Singapore)</option>
                    <option value="europe-west4">europe-west4</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 2-Column Runtime Policy & Webhooks Row */}
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <div className="glass-card space-y-5 p-6">
            <div className="flex items-center gap-3 border-b border-[#E2E8F0] pb-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                <Sliders className="h-5 w-5" />
              </div>
              <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A]">
                Điều tiết Concurrency &amp; Chính sách Watermark VN
              </h2>
            </div>

            <div className="rounded-[12px] border border-[#E2E8F0] bg-white/85 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[15px]">
                <label className="font-bold text-[#0F172A]">
                  Số job API song song tối đa (maxConcurrentApiJobs)
                </label>
                <span className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-3 py-1 font-mono text-sm font-bold text-[#C2410C] tabular-nums">
                  {maxConcurrency} luồng
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={8}
                step={1}
                value={maxConcurrency}
                onChange={(e) => setMaxConcurrency(Number(e.target.value))}
                className="range-orange mt-3.5 w-full"
              />
              <div className="mt-2 flex justify-between font-mono text-[13px] font-medium text-[#475569] tabular-nums">
                <span>1 (An toàn RPM thấp)</span>
                <span>4 (Khuyến nghị Fan-Out)</span>
                <span>8 (Enterprise Tier)</span>
              </div>
            </div>

            <div>
              <label className="mb-2 block text-[15px] font-semibold text-[#0F172A]">
                Chế độ chạy mặc định cho Run mới
              </label>
              <select
                value={defaultExecutionMode}
                onChange={(e) => setDefaultExecutionMode(e.target.value as ExecutionMode)}
                className="input-control min-h-[44px] w-full px-3.5 py-2.5 text-[15px]"
              >
                <option value="hybrid_flow_bridge">
                  Google Flow (Extension + Bridge · Mặc định dùng Flow Credits)
                </option>
                <option value="dry_run">Dry-Run + Local FFmpeg thật (không tốn phí / credits)</option>
                <option value="live_api">Official API Fallback (AI Studio / Vertex — sạch watermark VN)</option>
              </select>
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/95 p-4 transition-colors hover:border-[#FDBA74]">
              <input
                type="checkbox"
                checked={vnWatermarkStrictMode}
                onChange={(e) => setVnWatermarkStrictMode(e.target.checked)}
                className="mt-1 h-[18px] w-[18px] shrink-0 rounded-[4px] accent-[#FF5A1F]"
              />
              <div>
                <div className="text-[15px] font-bold text-[#C2410C]">
                  Bật Chính sách Khóa Visible Watermark tại Việt Nam (VN Strict Mode)
                </div>
                <p className="mt-1 text-[14px] leading-relaxed text-[#475569]">
                  {PRICING_2026.vnVisibleWatermarkWarning}
                </p>
              </div>
            </label>
          </div>

          {/* Distribution Tokens & Webhooks */}
          <div className="glass-card flex flex-col space-y-5 p-6">
            <div className="flex items-center gap-3 border-b border-[#E2E8F0] pb-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
                <Webhook className="h-5 w-5" />
              </div>
              <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0F172A]">
                Webhook &amp; Token Phân Phối Đa Nền Tảng (Tùy chọn)
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-2 block text-[15px] font-semibold text-[#0F172A]">
                  Postiz Webhook URL
                </label>
                <input
                  type="url"
                  value={postizWebhookUrl}
                  onChange={(e) => setPostizWebhookUrl(e.target.value)}
                  placeholder="https://postiz.local/api/webhook/..."
                  className="input-control min-h-[44px] w-full px-3.5 py-2.5 font-mono text-[14.5px]"
                />
              </div>
              <div>
                <label className="mb-2 block text-[15px] font-semibold text-[#0F172A]">
                  n8n Self-Hosted Webhook URL
                </label>
                <input
                  type="url"
                  value={n8nWebhookUrl}
                  onChange={(e) => setN8nWebhookUrl(e.target.value)}
                  placeholder="http://127.0.0.1:5678/webhook/flowforge"
                  className="input-control min-h-[44px] w-full px-3.5 py-2.5 font-mono text-[14.5px]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-2 flex items-center justify-between gap-1 text-[14px] font-semibold text-[#0F172A]">
                  <span>YouTube Token</span>
                  <span className="truncate font-mono text-[13px] font-medium text-[#475569]">
                    {settings?.youtubeAccessTokenMasked ?? 'Chưa có'}
                  </span>
                </label>
                <input
                  type="password"
                  value={youtubeAccessToken}
                  onChange={(e) => setYoutubeAccessToken(e.target.value)}
                  placeholder="ya29..."
                  autoComplete="off"
                  className="input-control min-h-[44px] w-full px-3 py-2.5 font-mono text-[14.5px]"
                />
              </div>
              <div>
                <label className="mb-2 flex items-center justify-between gap-1 text-[14px] font-semibold text-[#0F172A]">
                  <span>TikTok Token</span>
                  <span className="truncate font-mono text-[13px] font-medium text-[#475569]">
                    {settings?.tiktokAccessTokenMasked ?? 'Chưa có'}
                  </span>
                </label>
                <input
                  type="password"
                  value={tiktokAccessToken}
                  onChange={(e) => setTiktokAccessToken(e.target.value)}
                  placeholder="act...."
                  autoComplete="off"
                  className="input-control min-h-[44px] w-full px-3 py-2.5 font-mono text-[14.5px]"
                />
              </div>
              <div>
                <label className="mb-2 flex items-center justify-between gap-1 text-[14px] font-semibold text-[#0F172A]">
                  <span>IG/FB Token</span>
                  <span className="truncate font-mono text-[13px] font-medium text-[#475569]">
                    {settings?.igAccessTokenMasked ?? 'Chưa có'}
                  </span>
                </label>
                <input
                  type="password"
                  value={igAccessToken}
                  onChange={(e) => setIgAccessToken(e.target.value)}
                  placeholder="EAAG..."
                  autoComplete="off"
                  className="input-control min-h-[44px] w-full px-3 py-2.5 font-mono text-[14.5px]"
                />
              </div>
            </div>

            <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4">
              <div className="flex items-center gap-2 text-[14.5px] font-semibold text-[#047857]">
                <CheckCircle2 className="h-5 w-5 shrink-0" />
                <span>Không cần token vẫn xuất được PublishKit.zip đầy đủ</span>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="btn-primary min-h-[44px] shrink-0 whitespace-nowrap px-5 py-2.5 text-[15px]"
              >
                <Save className="h-4 w-4" />
                <span>{saving ? 'Đang lưu...' : 'Lưu cấu hình'}</span>
              </button>
            </div>
          </div>
        </div>
      </form>

      {/* Workspace Data Management: Clean Demo Workspace vs Reset & Reseed */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {/* Clean Workspace (Remove Demo Clutter Permanently, Keep User Projects & Keys) */}
        <div className="glass-card flex flex-col justify-between gap-4 border-[#FED7AA] p-6">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-xl font-bold text-[#C2410C]">
                Dọn sạch dữ liệu mẫu (Workspace trống)
              </h3>
              {settings?.demoCleared && (
                <span className="chip-success font-mono">ĐÃ DỌN SẠCH</span>
              )}
            </div>
            <p className="mt-1.5 text-[15px] leading-relaxed text-[#475569]">
              Xóa các kênh mẫu (&ldquo;Sài Gòn 2099&rdquo;, &ldquo;Sử Việt Điện Ảnh&rdquo;) và workflow demo để bắt đầu sạch sẽ với dự án riêng của bạn. <strong>Giữ nguyên toàn bộ dự án bạn đã tạo và các API key</strong>; không tự khôi phục lại khi khởi động lại server.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2.5">
            {!confirmClearDemo ? (
              <button
                type="button"
                onClick={() => setConfirmClearDemo(true)}
                className="btn-secondary min-h-[44px] shrink-0 whitespace-nowrap border-[#FED7AA] bg-[#FFF7ED] px-4 py-2.5 text-[15px] text-[#C2410C]"
              >
                <Trash2 className="h-4 w-4 text-[#EA580C]" />
                <span>Dọn sạch dữ liệu mẫu (Workspace trống)</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setConfirmClearDemo(false)}
                  className="btn-secondary min-h-[44px] px-4 py-2.5 text-[15px]"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={clearingDemo}
                  onClick={() => void handleClearDemo()}
                  className="btn-primary min-h-[44px] shrink-0 whitespace-nowrap px-4 py-2.5 text-[15px]"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>{clearingDemo ? 'Đang dọn dữ liệu mẫu...' : 'Xác nhận dọn dữ liệu mẫu'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Danger Zone: Reset & Reseed */}
        <div className="glass-card flex flex-col justify-between gap-4 border-[#FECACA] p-6">
          <div>
            <h3 className="font-display text-xl font-bold text-[#DC2626]">
              Khôi phục dữ liệu mẫu Demo (Reset &amp; Reseed SQLite)
            </h3>
            <p className="mt-1.5 text-[15px] leading-relaxed text-[#475569]">
              Xóa toàn bộ các phiên chạy thử và nạp lại 6 Case Blueprints, 2 kênh mẫu (&ldquo;Sài Gòn 2099&rdquo; &amp; &ldquo;Sử Việt Điện Ảnh&rdquo;), Visual Bible và 3 Workflow chuẩn. Giữ nguyên API key cục bộ.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2.5">
            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-[15px] font-semibold text-[#B91C1C] transition-colors hover:bg-[#FEE2E2]"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Đặt lại &amp; Nạp dữ liệu mẫu</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="btn-secondary min-h-[44px] px-4 py-2.5 text-[15px]"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => void handleResetSeed()}
                  className="btn-destructive inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap px-4 py-2.5 text-[15px] font-semibold"
                >
                  <RotateCcw className={`h-4 w-4 ${resetting ? 'animate-spin' : ''}`} />
                  <span>{resetting ? 'Đang khôi phục...' : 'Xác nhận Reset Database'}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
