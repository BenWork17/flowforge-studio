import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  FolderSearch,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sliders,
  Webhook,
} from 'lucide-react';
import type { ExecutionMode, MaskedSettingsResponse } from '@shared/index';
import { PRICING_2026 } from '@shared/index';
import { api } from '@/lib/api';
import { useStudioStore } from '@/lib/store';

export function SettingsPage(): React.ReactElement {
  const health = useStudioStore((s) => s.health);
  const storeSettings = useStudioStore((s) => s.settings);
  const refreshSystemStatus = useStudioStore((s) => s.refreshSystemStatus);
  const bootstrap = useStudioStore((s) => s.bootstrap);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [settings, setSettings] = useState<MaskedSettingsResponse | null>(storeSettings);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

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
  const [defaultExecutionMode, setDefaultExecutionMode] = useState<ExecutionMode>('dry_run');

  const loadData = async (): Promise<void> => {
    setLoading(true);
    try {
      const [cfg] = await Promise.all([api.getSettings(), refreshSystemStatus()]);
      setSettings(cfg);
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
      };
      const updated = await api.updateSettings(payload);
      setSettings(updated);
      setGeminiApiKey('');
      setVertexApiKey('');
      setYoutubeAccessToken('');
      setTiktokAccessToken('');
      setIgAccessToken('');
      await refreshSystemStatus();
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

  return (
    <div className="w-full space-y-6 font-sans text-[#0F172A]">
      {/* Top Advisory Banner: Dual Track Separation */}
      <div className="glass-card border-l-4 border-l-[#FF5A1F] p-5">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="space-y-1.5">
            <h2 className="font-display text-[1.15rem] font-bold text-[#0F172A]">
              Kiến trúc tách bạch 2 đường Credential (T12/2026 — Đã xác minh ngừng veo-3.1-preview trên AI Studio)
            </h2>
            <p className="text-[15px] leading-relaxed text-[#475569]">
              Toàn bộ{' '}
              <code className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 font-mono text-[13.5px] font-semibold text-[#C2410C]">
                veo-3.1-*-preview
              </code>{' '}
              trên Gemini Developer API đã ngừng hoạt động từ 22/10/2026. FlowForge Studio tách riêng{' '}
              <strong className="text-[#0F172A]">Đường A (AI Studio: GEMINI_API_KEY)</strong> cho Gemini Omni 1.2 Flash, Standalone Upscaling, Nano Banana, Lyria 3.5 &amp; TTS và{' '}
              <strong className="text-[#0F172A]">Đường B (Vertex AI GA: VERTEX_API_KEY / GCP Project)</strong> cho Veo 3.1 Lite/Fast/Standard.
            </p>
          </div>
        </div>
      </div>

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
        {/* 2-Column Track A & Track B Side-by-Side */}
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
                    Đường A — Google AI Studio (Gemini Developer API)
                  </h2>
                  <p className="mt-0.5 text-[14.5px] text-[#475569]">
                    Omni 1.2 Flash, Standalone Upscaling, Nano Banana, Lyria 3.5, Gemini 3.8 TTS, Vision QA &amp; YT #14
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
                {settings?.geminiApiConfigured ? 'CONFIGURED' : 'CHƯA CẤU HÌNH'}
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
                    Mở khóa chế độ Live cho Vision Continuity QA (<span className="font-mono font-semibold text-[#0F172A]">/bridge</span>) và phân tích YouTube URL (<span className="font-mono font-semibold text-[#0F172A]">#14</span>)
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
                    Đường B — Vertex AI GA (Veo 3.1 Production)
                  </h2>
                  <p className="mt-0.5 text-[14.5px] text-[#475569]">
                    veo-3.1-lite / fast / generate-001 sạch visible watermark tại Việt Nam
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
                {settings?.vertexApiConfigured ? 'CONFIGURED' : 'CHƯA CẤU HÌNH'}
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
                <option value="dry_run">Dry-Run + Local FFmpeg thật (không tốn phí API)</option>
                <option value="hybrid_flow_bridge">Hybrid Google Flow Companion Bridge</option>
                <option value="live_api">Live Official API (AI Studio / Vertex AI)</option>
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

      {/* Danger Zone: Reset & Reseed */}
      <section className="glass-card border-[#FECACA] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="font-display text-xl font-bold text-[#DC2626]">
              Khôi phục dữ liệu mẫu Demo (Reset &amp; Reseed SQLite)
            </h3>
            <p className="mt-1.5 text-[15px] leading-relaxed text-[#475569]">
              Xóa toàn bộ các phiên chạy thử và nạp lại 6 Case Blueprints, 2 kênh mẫu (&ldquo;Sài Gòn 2099&rdquo; &amp; &ldquo;Sử Việt Điện Ảnh&rdquo;), Visual Bible và 3 Workflow chuẩn. Giữ nguyên API key cục bộ.
            </p>
          </div>
          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-[15px] font-semibold text-[#B91C1C] transition-colors hover:bg-[#FEE2E2]"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Đặt lại &amp; Nạp dữ liệu mẫu</span>
            </button>
          ) : (
            <div className="flex items-center gap-2.5">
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
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
