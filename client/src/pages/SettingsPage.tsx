import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FolderCheck,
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

  // Progressive disclosure toggles
  const [guideOverride, setGuideOverride] = useState<boolean | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Chrome Extension Pairing & Downloads Allowlist
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [revealingToken, setRevealingToken] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [unpairingExt, setUnpairingExt] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedExtPath, setCopiedExtPath] = useState(false);
  const [allowedDownloadsDir, setAllowedDownloadsDir] = useState('');

  // Credentials & Advanced Runtime settings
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
  const showInstallGuide = guideOverride !== null ? guideOverride : !extConnected;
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
        title: 'Đã xoay vòng Pairing Token',
        description: 'Hãy dán token mới vào Chrome Side-Panel Extension.',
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
      pushToast({ tone: 'info', title: 'Đã hủy ghép nối Chrome Extension' });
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
        title: 'Đã lưu thư mục Downloads cấp phép',
        description: updated.allowedDownloadsDir || allowedDownloadsDir,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Cập nhật thư mục thất bại',
        description:
          err instanceof Error
            ? err.message
            : 'Không được chọn ổ gốc hoặc thư mục user root.',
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
        description: 'Secret lưu tại data/secrets.local.json và luôn che mask trên UI.',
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
      pushToast({ tone: 'success', title: 'Đã khôi phục dữ liệu mẫu Demo' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Reset dữ liệu thất bại',
        description: err instanceof Error ? err.message : '',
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
        description: err instanceof Error ? err.message : '',
      });
    } finally {
      setClearingDemo(false);
    }
  };

  return (
    <div className="w-full space-y-5 font-sans text-[#0F172A]">
      {/* 1. Chrome Extension Pairing + Allowed Downloads Dir */}
      <section className="border-beam p-5">
        <div className="relative z-[2] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4">
            <div className="flex items-center gap-3">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border ${
                  extConnected
                    ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                    : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]'
                }`}
              >
                <Puzzle className="h-5 w-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-lg font-bold text-[#0F172A]">
                    Chrome Side-Panel Extension &amp; Thư Mục Downloads
                  </h2>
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
                <p className="text-sm text-[#475569]">
                  Kết nối cục bộ với <code className="font-mono font-semibold text-[#C2410C]">flow.google</code> bằng Token 256-bit — tự bắt clip MP4 tải về.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setGuideOverride(!showInstallGuide)}
                className="btn-secondary min-h-[38px] px-3 py-1.5 text-[13.5px]"
              >
                {showInstallGuide ? 'Ẩn hướng dẫn cài' : 'Hướng dẫn cài (3 bước)'}
              </button>
              <button
                type="button"
                onClick={() => void loadData()}
                className="btn-secondary min-h-[38px] px-3 py-1.5 text-[13.5px]"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                <span>Làm mới</span>
              </button>
            </div>
          </div>

          <div className={`grid grid-cols-1 gap-5 ${showInstallGuide ? 'xl:grid-cols-12' : ''}`}>
            <div className={`space-y-4 ${showInstallGuide ? 'xl:col-span-7' : 'grid grid-cols-1 gap-4 xl:grid-cols-2 xl:space-y-0'}`}>
              {/* Pairing Token */}
              <div className="rounded-[12px] border border-[#E2E8F0] bg-white/92 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[15px] font-bold text-[#0F172A]">Pairing Token (256-bit)</div>
                  <span
                    className={`rounded-[6px] border px-2.5 py-0.5 font-mono text-[13px] font-semibold ${
                      pairedExtensionId
                        ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                        : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]'
                    }`}
                  >
                    {pairedExtensionId ? `ID: ${pairedExtensionId}` : 'Chưa ghim Extension'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1 overflow-x-auto rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-sm font-bold text-[#0F172A]">
                    {revealedToken ?? maskedPairingToken}
                  </div>
                  {revealedToken && (
                    <button
                      type="button"
                      onClick={() => void handleCopyToken()}
                      className="btn-primary min-h-[40px] shrink-0 px-3.5 py-2 text-sm"
                    >
                      {copiedToken ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                      <span>{copiedToken ? 'Đã Copy' : 'Copy'}</span>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={revealingToken}
                    onClick={() => void handleRevealToken()}
                    className="btn-primary min-h-[38px] px-3.5 py-1.5 text-sm"
                  >
                    {revealedToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    <span>{revealedToken ? 'Ẩn Token' : 'Hiện Token'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={rotatingToken}
                    onClick={() => void handleRotateToken()}
                    className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-sm"
                  >
                    <RefreshCw className={`h-4 w-4 text-[#EA580C] ${rotatingToken ? 'animate-spin' : ''}`} />
                    <span>Xoay vòng</span>
                  </button>
                  <button
                    type="button"
                    disabled={unpairingExt || !pairedExtensionId}
                    onClick={() => void handleUnpairExtension()}
                    className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-1.5 text-sm font-semibold text-[#B91C1C] transition-colors hover:bg-[#FEE2E2] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Unlink className="h-4 w-4" />
                    <span>Hủy ghép</span>
                  </button>
                </div>

                {lastSeenAt && (
                  <div className="font-mono text-[13px] text-[#64748B]">
                    Heartbeat: {new Date(lastSeenAt).toLocaleString('vi-VN')}
                  </div>
                )}
              </div>

              {/* Allowed Downloads Dir */}
              <div className="rounded-[12px] border border-[#E2E8F0] bg-white/92 p-4 space-y-3">
                <div className="flex items-center gap-2 text-[15px] font-bold text-[#0F172A]">
                  <FolderCheck className="h-5 w-5 text-[#10B981]" />
                  <span>Thư mục Downloads cấp phép</span>
                </div>
                <p className="text-[13.5px] leading-relaxed text-[#475569]">
                  Server chỉ đọc clip <code className="font-mono font-semibold text-[#0F172A]">.mp4</code> trong thư mục này khi Extension tự bắt hoặc khi quét từ <code className="font-mono font-semibold text-[#C2410C]">/bridge</code>.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={allowedDownloadsDir}
                    onChange={(e) => setAllowedDownloadsDir(e.target.value)}
                    placeholder="C:\\Users\\ACER\\Downloads"
                    className="input-control min-h-[40px] min-w-0 flex-1 font-mono text-sm"
                  />
                  <button
                    type="button"
                    disabled={savingDownloadsDir || !allowedDownloadsDir.trim()}
                    onClick={() => void handleSaveDownloadsDir()}
                    className="btn-secondary min-h-[40px] shrink-0 px-3.5 py-2 text-sm"
                  >
                    <Save className="h-4 w-4 text-[#EA580C]" />
                    <span>{savingDownloadsDir ? 'Đang lưu...' : 'Lưu'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Collapsible 3-step install guide (auto-hidden when connected) */}
            {showInstallGuide && (
              <div className="flex flex-col justify-between rounded-[12px] border border-[#FED7AA] bg-[#FFF7ED]/85 p-4 xl:col-span-5">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-base font-bold text-[#C2410C]">
                      Cài nhanh Extension (3 bước · 30s)
                    </h3>
                    <span className="rounded-[6px] border border-[#FED7AA] bg-white px-2 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                      MV3
                    </span>
                  </div>
                  <ol className="space-y-2.5 text-[14px] leading-relaxed text-[#0F172A]">
                    <li className="flex items-start gap-2.5">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#FF5A1F] font-mono text-[13px] font-bold text-white">1</span>
                      <span>Mở <code className="rounded border border-[#FED7AA] bg-white px-1.5 py-0.5 font-mono text-[13px] font-semibold text-[#C2410C]">chrome://extensions</code> và bật <strong>Developer mode</strong>.</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#FF5A1F] font-mono text-[13px] font-bold text-white">2</span>
                      <div className="min-w-0 flex-1">
                        <span>Bấm <strong>Load unpacked</strong> → chọn thư mục:</span>
                        <div className="mt-1 flex items-center gap-2">
                          <code className="min-w-0 flex-1 truncate rounded border border-[#FED7AA] bg-white px-2 py-1 font-mono text-[13px] font-bold text-[#0F172A]">
                            d:\google-flow\extension
                          </code>
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText('d:\\google-flow\\extension');
                              setCopiedExtPath(true);
                              pushToast({ tone: 'success', title: 'Đã copy đường dẫn extension' });
                              window.setTimeout(() => setCopiedExtPath(false), 1600);
                            }}
                            className="btn-secondary min-h-[34px] shrink-0 px-2.5 py-1 text-[13px]"
                          >
                            {copiedExtPath ? <Check className="h-3.5 w-3.5 text-[#10B981]" /> : <Copy className="h-3.5 w-3.5" />}
                            <span>{copiedExtPath ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                      </div>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#FF5A1F] font-mono text-[13px] font-bold text-white">3</span>
                      <span>Mở <strong>flow.google</strong>, bật Side Panel <strong>FlowForge Companion</strong> và dán <strong>Pairing Token</strong>.</span>
                    </li>
                  </ol>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#FED7AA] pt-3">
                  <span className="text-[13px] font-semibold text-[#047857]">✓ Không đọc cookie · ToS-Safe</span>
                  <a
                    href="https://flow.google/"
                    target="_blank"
                    rel="noreferrer"
                    className="btn-primary min-h-[36px] px-3.5 py-1.5 text-sm"
                  >
                    <span>Mở flow.google</span>
                    <ExternalLink className="h-4 w-4" />
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 2. Clean GEMINI_API_KEY Card + Collapsible Advanced Settings */}
      <form onSubmit={handleSave} className="space-y-5">
        <section className="glass-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]">
                <KeyRound className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  Google AI Studio Key (<code className="font-mono text-base text-[#0369A1]">GEMINI_API_KEY</code>)
                </h2>
                <p className="text-sm text-[#475569]">
                  Dùng cho AI viết kịch bản (/autopilot &amp; /explainer), giọng đọc TTS tiếng Việt, tạo chân dung &amp; Vision QA.
                </p>
              </div>
            </div>
            <span
              className={`rounded-[6px] border px-2.5 py-1 font-mono text-[13px] font-bold ${
                settings?.geminiApiConfigured
                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
                  : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]'
              }`}
            >
              {settings?.geminiApiConfigured
                ? `ĐÃ LƯU · ${settings.geminiApiKeyMasked ?? '••••••'}`
                : 'CHƯA CẤU HÌNH'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[260px] flex-1">
              <KeyRound className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-[#64748B]" />
              <input
                type="password"
                value={geminiApiKey}
                onChange={(e) => setGeminiApiKey(e.target.value)}
                placeholder="Dán GEMINI_API_KEY mới (AIzaSy...) — để trống nếu giữ nguyên"
                autoComplete="off"
                className="input-control min-h-[42px] w-full py-2 pr-4 pl-10 font-mono text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="btn-primary min-h-[42px] shrink-0 px-5 py-2 text-sm"
            >
              <Save className="h-4 w-4" />
              <span>{saving ? 'Đang lưu...' : 'Lưu cài đặt'}</span>
            </button>
          </div>
        </section>

        {/* 3. Collapsed Advanced Settings Accordion */}
        <section className="glass-card overflow-hidden">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            aria-expanded={advancedOpen}
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-[#FFF7ED]/60"
          >
            <div className="flex items-center gap-3">
              <Sliders className="h-5 w-5 text-[#EA580C]" />
              <div>
                <div className="font-display text-base font-bold text-[#0F172A]">
                  Cài Đặt Nâng Cao
                </div>
                <div className="text-[13.5px] text-[#475569]">
                  Chẩn đoán hệ thống, Vertex AI GA, Concurrency / Chính sách VN, Postiz / n8n &amp; Social Tokens
                </div>
              </div>
            </div>
            {advancedOpen ? (
              <ChevronDown className="h-5 w-5 shrink-0 text-[#64748B]" />
            ) : (
              <ChevronRight className="h-5 w-5 shrink-0 text-[#64748B]" />
            )}
          </button>

          {advancedOpen && (
            <div className="space-y-5 border-t border-[#E2E8F0] p-5">
              {/* 1-Line System Diagnostics Strip */}
              <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-[13.5px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A]">
                  <Cpu className="h-4 w-4 text-[#0EA5E9]" />
                  FFmpeg:{' '}
                  <strong className={health?.ffmpegAvailable ? 'text-[#047857]' : 'text-[#B91C1C]'}>
                    {health?.ffmpegAvailable
                      ? health.ffmpegVersion?.match(/\d+\.\d+(\.\d+)?/)?.[0] ?? 'OK'
                      : 'Thiếu'}
                  </strong>
                </span>
                <span className="text-[#CBD5E1]">|</span>
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A]">
                  <Database className="h-4 w-4 text-[#EA580C]" />
                  SQLite:{' '}
                  <strong className="font-mono text-[#047857]">
                    {health?.sqliteWalMode ? 'WAL OK' : 'Pending'} · Node {health?.nodeVersion ?? 'v24+'}
                  </strong>
                </span>
                <span className="text-[#CBD5E1]">|</span>
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A]">
                  <ShieldCheck className="h-4 w-4 text-[#10B981]" />
                  Secrets: <code className="font-mono text-[#475569]">data/secrets.local.json</code>
                </span>
              </div>

              <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                {/* Vertex AI GA */}
                <div className="rounded-[12px] border border-[#E2E8F0] bg-white/90 p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-base font-bold text-[#0F172A]">
                      Vertex AI GA (Veo 3.1 sạch watermark VN)
                    </h3>
                    <span className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 font-mono text-[13px] font-semibold text-[#475569]">
                      {settings?.vertexApiConfigured ? settings.vertexApiKeyMasked ?? 'ĐÃ LƯU' : 'Tùy chọn'}
                    </span>
                  </div>
                  <input
                    type="password"
                    value={vertexApiKey}
                    onChange={(e) => setVertexApiKey(e.target.value)}
                    placeholder="VERTEX_API_KEY (Express Mode)"
                    autoComplete="off"
                    className="input-control min-h-[40px] w-full font-mono text-sm"
                  />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                        GCP Project ID
                      </label>
                      <input
                        type="text"
                        value={vertexProjectId}
                        onChange={(e) => setVertexProjectId(e.target.value)}
                        placeholder="vd: flowforge-prod-vn"
                        className="input-control min-h-[40px] w-full font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                        Vertex Region
                      </label>
                      <select
                        value={vertexLocation}
                        onChange={(e) => setVertexLocation(e.target.value)}
                        className="input-control min-h-[40px] w-full font-mono text-sm"
                      >
                        <option value="us-central1">us-central1 (GA)</option>
                        <option value="asia-southeast1">asia-southeast1 (Singapore)</option>
                        <option value="europe-west4">europe-west4</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Runtime Policy */}
                <div className="rounded-[12px] border border-[#E2E8F0] bg-white/90 p-4 space-y-3.5">
                  <h3 className="font-display text-base font-bold text-[#0F172A]">
                    Concurrency &amp; Chính sách Watermark VN
                  </h3>
                  <div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-semibold text-[#0F172A]">Job API song song tối đa</span>
                      <span className="font-mono font-bold text-[#C2410C]">{maxConcurrency} luồng</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={8}
                      step={1}
                      value={maxConcurrency}
                      onChange={(e) => setMaxConcurrency(Number(e.target.value))}
                      className="range-orange mt-2 w-full"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[13.5px] font-semibold text-[#475569]">
                      Chế độ chạy mặc định cho Run mới
                    </label>
                    <select
                      value={defaultExecutionMode}
                      onChange={(e) => setDefaultExecutionMode(e.target.value as ExecutionMode)}
                      className="input-control min-h-[40px] w-full text-sm"
                    >
                      <option value="hybrid_flow_bridge">Google Flow (Extension + Bridge)</option>
                      <option value="dry_run">Dry-Run + Local FFmpeg thật</option>
                      <option value="live_api">Official API Fallback (AI Studio / Vertex)</option>
                    </select>
                  </div>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-[9px] border border-[#FED7AA] bg-[#FFF7ED] p-3">
                    <input
                      type="checkbox"
                      checked={vnWatermarkStrictMode}
                      onChange={(e) => setVnWatermarkStrictMode(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[#FF5A1F]"
                    />
                    <span className="text-[13.5px] leading-snug text-[#475569]">
                      <strong className="text-[#C2410C]">VN Strict Mode:</strong>{' '}
                      {PRICING_2026.vnVisibleWatermarkWarning}
                    </span>
                  </label>
                </div>
              </div>

              {/* Webhooks & Social Tokens */}
              <div className="rounded-[12px] border border-[#E2E8F0] bg-white/90 p-4 space-y-3.5">
                <div className="flex items-center gap-2 font-display text-base font-bold text-[#0F172A]">
                  <Webhook className="h-4 w-4 text-[#EA580C]" />
                  <span>Postiz / n8n Webhook &amp; Social Tokens (Tùy chọn)</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    type="url"
                    value={postizWebhookUrl}
                    onChange={(e) => setPostizWebhookUrl(e.target.value)}
                    placeholder="Postiz Webhook URL (https://postiz.local/...)"
                    className="input-control min-h-[40px] w-full font-mono text-sm"
                  />
                  <input
                    type="url"
                    value={n8nWebhookUrl}
                    onChange={(e) => setN8nWebhookUrl(e.target.value)}
                    placeholder="n8n Webhook URL (http://127.0.0.1:5678/...)"
                    className="input-control min-h-[40px] w-full font-mono text-sm"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 flex items-center justify-between text-[13px] font-semibold text-[#475569]">
                      <span>YouTube Token</span>
                      <span className="font-mono">{settings?.youtubeAccessTokenMasked ?? 'Trống'}</span>
                    </label>
                    <input
                      type="password"
                      value={youtubeAccessToken}
                      onChange={(e) => setYoutubeAccessToken(e.target.value)}
                      placeholder="ya29..."
                      autoComplete="off"
                      className="input-control min-h-[38px] w-full font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 flex items-center justify-between text-[13px] font-semibold text-[#475569]">
                      <span>TikTok Token</span>
                      <span className="font-mono">{settings?.tiktokAccessTokenMasked ?? 'Trống'}</span>
                    </label>
                    <input
                      type="password"
                      value={tiktokAccessToken}
                      onChange={(e) => setTiktokAccessToken(e.target.value)}
                      placeholder="act...."
                      autoComplete="off"
                      className="input-control min-h-[38px] w-full font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 flex items-center justify-between text-[13px] font-semibold text-[#475569]">
                      <span>IG/FB Token</span>
                      <span className="font-mono">{settings?.igAccessTokenMasked ?? 'Trống'}</span>
                    </label>
                    <input
                      type="password"
                      value={igAccessToken}
                      onChange={(e) => setIgAccessToken(e.target.value)}
                      placeholder="EAAG..."
                      autoComplete="off"
                      className="input-control min-h-[38px] w-full font-mono text-sm"
                    />
                  </div>
                </div>
                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={saving}
                    className="btn-primary min-h-[40px] px-4 py-2 text-sm"
                  >
                    <Save className="h-4 w-4" />
                    <span>{saving ? 'Đang lưu...' : 'Lưu cài đặt nâng cao'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      </form>

      {/* 4. Compact 1-Row Demo Data Clear / Reset Bar */}
      <section className="glass-card flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[15px] font-bold text-[#0F172A]">Quản lý dữ liệu mẫu Demo</span>
            {settings?.demoCleared && (
              <span className="chip-success font-mono text-[13px]">ĐÃ DỌN SẠCH</span>
            )}
          </div>
          <p className="text-[13.5px] text-[#475569]">
            Dọn kênh/workflow mẫu để dùng workspace sạch (giữ dự án của bạn &amp; API key), hoặc nạp lại dữ liệu demo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!confirmClearDemo ? (
            <button
              type="button"
              onClick={() => {
                setConfirmReset(false);
                setConfirmClearDemo(true);
              }}
              className="btn-secondary min-h-[38px] border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-1.5 text-sm text-[#C2410C]"
            >
              <Trash2 className="h-4 w-4 text-[#EA580C]" />
              <span>Dọn dữ liệu mẫu</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearDemo(false)}
                className="btn-secondary min-h-[38px] px-3 py-1.5 text-sm"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={clearingDemo}
                onClick={() => void handleClearDemo()}
                className="btn-primary min-h-[38px] px-3.5 py-1.5 text-sm"
              >
                {clearingDemo ? 'Đang dọn...' : 'Xác nhận dọn'}
              </button>
            </div>
          )}

          {!confirmReset ? (
            <button
              type="button"
              onClick={() => {
                setConfirmClearDemo(false);
                setConfirmReset(true);
              }}
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-1.5 text-sm font-semibold text-[#B91C1C] transition-colors hover:bg-[#FEE2E2]"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Reset &amp; Nạp Demo</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="btn-secondary min-h-[38px] px-3 py-1.5 text-sm"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={() => void handleResetSeed()}
                className="btn-destructive inline-flex min-h-[38px] items-center gap-1.5 px-3.5 py-1.5 text-sm font-semibold"
              >
                <RotateCcw className={`h-4 w-4 ${resetting ? 'animate-spin' : ''}`} />
                <span>{resetting ? 'Đang khôi phục...' : 'Xác nhận Reset'}</span>
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
