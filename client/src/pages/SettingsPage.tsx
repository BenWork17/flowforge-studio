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
    <div className="mx-auto max-w-6xl space-y-6 p-6 font-sans text-[#1C1917]">
      {/* Top Advisory Banner: Dual Track Separation */}
      <div className="rounded-[8px] border border-[#D97706]/35 bg-[#FFFBEB] p-4 shadow-[0_2px_8px_rgba(146,64,14,0.08)]">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[#D97706]/25 bg-[#D97706]/12 text-[#B45309]">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="space-y-1 text-xs leading-relaxed text-[#57534E]">
            <div className="font-display text-sm font-normal text-[#1C1917]">
              Kiến trúc tách bạch 2 đường Credential (T12/2026 — Đã xác minh ngừng veo-3.1-preview trên AI Studio)
            </div>
            <p>
              Toàn bộ{' '}
              <code className="rounded-[4px] border border-[#D97706]/25 bg-[#D97706]/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#B45309]">
                veo-3.1-*-preview
              </code>{' '}
              trên Gemini Developer API đã ngừng hoạt động từ 22/10/2026. FlowForge Studio tách riêng{' '}
              <strong className="text-[#1C1917]">Đường A (AI Studio: GEMINI_API_KEY)</strong> cho Gemini Omni 1.2 Flash, Standalone Upscaling, Nano Banana, Lyria 3.5 &amp; TTS và{' '}
              <strong className="text-[#1C1917]">Đường B (Vertex AI GA: VERTEX_API_KEY / GCP Project)</strong> cho Veo 3.1 Lite/Fast/Standard.
            </p>
          </div>
        </div>
      </div>

      {/* System Diagnostics Strip */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-4 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
          <div className="flex items-center justify-between text-xs text-[#78716C]">
            <span className="flex items-center gap-1.5 font-semibold text-[#57534E]">
              <Cpu className="h-4 w-4 text-[#0284C7]" /> FFmpeg Local
            </span>
            <span
              className={`rounded-[4px] border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                health?.ffmpegAvailable
                  ? 'border-[#16A34A]/25 bg-[#16A34A]/12 text-[#15803D]'
                  : 'border-[#DC2626]/25 bg-[#DC2626]/10 text-[#DC2626]'
              }`}
            >
              {health?.ffmpegAvailable ? 'SẴN SÀNG' : 'THIẾU'}
            </span>
          </div>
          <div className="mt-2 truncate font-mono text-xs font-semibold text-[#1C1917]">
            {health?.ffmpegVersion ?? 'Chưa phát hiện phiên bản'}
          </div>
          <div className="mt-1 text-[11px] text-[#78716C]">
            Dùng execFile an toàn (không shell interpolation)
          </div>
        </div>

        <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-4 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
          <div className="flex items-center justify-between text-xs text-[#78716C]">
            <span className="flex items-center gap-1.5 font-semibold text-[#57534E]">
              <Database className="h-4 w-4 text-[#92400E]" /> SQLite Built-in
            </span>
            <span
              className={`rounded-[4px] border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                health?.sqliteWalMode
                  ? 'border-[#16A34A]/25 bg-[#16A34A]/12 text-[#15803D]'
                  : 'border-[#D97706]/25 bg-[#D97706]/12 text-[#B45309]'
              }`}
            >
              {health?.sqliteWalMode ? 'WAL BẬT' : 'CHỜ KIỂM TRA'}
            </span>
          </div>
          <div className="mt-2 font-mono text-xs font-semibold text-[#1C1917]">
            Node {health?.nodeVersion ?? 'v24+'} · node:sqlite
          </div>
          <div className="mt-1 text-[11px] text-[#78716C]">
            Checkpoint DAG bền vững qua khởi động lại server
          </div>
        </div>

        <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-4 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
          <div className="flex items-center justify-between text-xs text-[#78716C]">
            <span className="flex items-center gap-1.5 font-semibold text-[#57534E]">
              <FolderSearch className="h-4 w-4 text-[#D97706]" /> Watch-Folder Inbox
            </span>
            <span className="rounded-[4px] border border-[#0284C7]/25 bg-[#0284C7]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#0369A1]">
              750ms DEBOUNCE
            </span>
          </div>
          <div
            className="mt-2 truncate font-mono text-xs font-semibold text-[#1C1917]"
            title={settings?.watchFolderPath}
          >
            {settings?.watchFolderPath ?? health?.watchFolderPath ?? 'data/flow-inbox'}
          </div>
          <div className="mt-1 text-[11px] text-[#78716C]">
            Lọc tệp tải dở .crdownload / .part / .tmp
          </div>
        </div>

        <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-4 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
          <div className="flex items-center justify-between text-xs text-[#78716C]">
            <span className="flex items-center gap-1.5 font-semibold text-[#57534E]">
              <ShieldCheck className="h-4 w-4 text-[#16A34A]" /> Bảo mật Secret
            </span>
            <button
              type="button"
              onClick={() => void loadData()}
              className="rounded-[8px] p-1 text-[#78716C] transition-colors hover:bg-[#F5F5F4] hover:text-[#1C1917]"
              title="Làm mới chẩn đoán"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <div className="mt-2 font-mono text-xs font-semibold text-[#1C1917]">data/secrets.local.json</div>
          <div className="mt-1 text-[11px] text-[#78716C]">
            Đã .gitignore tuyệt đối · Chỉ hiển thị chuỗi mask
          </div>
        </div>
      </section>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Track A & Track B Side-by-Side */}
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Path A: AI Studio */}
          <div className="rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
            <div className="flex items-center justify-between gap-2 border-b border-[#E7E5E4] pb-3.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[#0284C7]/25 bg-[#0284C7]/10 font-mono text-xs font-bold text-[#0369A1]">
                  A
                </span>
                <div>
                  <h2 className="font-display text-base font-normal text-[#1C1917]">
                    Đường A — Google AI Studio (Gemini Developer API)
                  </h2>
                  <p className="text-[11px] text-[#78716C]">
                    Omni 1.2 Flash, Standalone Upscaling, Nano Banana, Lyria 3.5, Gemini 3.8 TTS, Vision QA &amp; YT #14
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 rounded-[4px] border px-2.5 py-1 font-mono text-[10px] font-semibold ${
                  settings?.geminiApiConfigured
                    ? 'border-[#16A34A]/25 bg-[#16A34A]/12 text-[#15803D]'
                    : 'border-[#E7E5E4] bg-[#F5F5F4] text-[#57534E]'
                }`}
              >
                {settings?.geminiApiConfigured ? 'CONFIGURED' : 'CHƯA CẤU HÌNH'}
              </span>
            </div>

            <div className="mt-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#E7E5E4] bg-white px-3.5 py-2.5 text-xs">
                <span className="text-[#78716C]">Trạng thái GEMINI_API_KEY hiện tại</span>
                <span className="font-mono font-semibold text-[#0369A1]">
                  {settings?.geminiApiConfigured
                    ? settings.geminiApiKeyMasked ?? '••••••'
                    : 'Chưa nhập (chạy Dry-Run)'}
                </span>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#1C1917]">
                  Cập nhật GEMINI_API_KEY mới (để trống nếu giữ nguyên)
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#78716C]" />
                  <input
                    type="password"
                    value={geminiApiKey}
                    onChange={(e) => setGeminiApiKey(e.target.value)}
                    placeholder="AIzaSy... (Paid Tier AI Studio)"
                    autoComplete="off"
                    className="w-full rounded-[8px] border border-[#E7E5E4] bg-white py-2 pr-3 pl-9 font-mono text-xs text-[#1C1917] placeholder:text-[#78716C] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                  />
                </div>
              </div>

              <div className="rounded-[8px] border border-[#E7E5E4] bg-[#FEF3C7]/45 p-3.5 text-[11px] text-[#57534E]">
                <div className="font-semibold text-[#1C1917]">Model &amp; Hạn mức Đường A:</div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4">
                  <li>
                    <code className="rounded-[4px] border border-[#E7E5E4] bg-white px-1 py-0.5 font-mono text-[10px] text-[#92400E]">
                      gemini-omni-1.2-flash
                    </code>{' '}
                    qua Interactions API (tối đa 6 ảnh ref, 360p{' '}
                    <span className="font-mono tabular-nums">$0.023/s</span> → 4K{' '}
                    <span className="font-mono tabular-nums">$0.209/s</span>)
                  </li>
                  <li>
                    Mở khóa chế độ Live cho Vision Continuity QA (<span className="font-mono">/bridge</span>) và phân tích YouTube URL (<span className="font-mono">#14</span>)
                  </li>
                </ul>
              </div>
            </div>
          </div>

          {/* Path B: Vertex AI GA */}
          <div className="rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
            <div className="flex items-center justify-between gap-2 border-b border-[#E7E5E4] pb-3.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[#16A34A]/25 bg-[#16A34A]/12 font-mono text-xs font-bold text-[#15803D]">
                  B
                </span>
                <div>
                  <h2 className="font-display text-base font-normal text-[#1C1917]">
                    Đường B — Vertex AI GA (Veo 3.1 Production)
                  </h2>
                  <p className="text-[11px] text-[#78716C]">
                    veo-3.1-lite / fast / generate-001 sạch visible watermark tại Việt Nam
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 rounded-[4px] border px-2.5 py-1 font-mono text-[10px] font-semibold ${
                  settings?.vertexApiConfigured
                    ? 'border-[#16A34A]/25 bg-[#16A34A]/12 text-[#15803D]'
                    : 'border-[#E7E5E4] bg-[#F5F5F4] text-[#57534E]'
                }`}
              >
                {settings?.vertexApiConfigured ? 'CONFIGURED' : 'CHƯA CẤU HÌNH'}
              </span>
            </div>

            <div className="mt-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#E7E5E4] bg-white px-3.5 py-2.5 text-xs">
                <span className="text-[#78716C]">Trạng thái VERTEX_API_KEY hiện tại</span>
                <span className="font-mono font-semibold text-[#15803D]">
                  {settings?.vertexApiConfigured
                    ? settings.vertexApiKeyMasked ?? '••••••'
                    : 'Chưa nhập (chạy Dry-Run)'}
                </span>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#1C1917]">
                  Cập nhật VERTEX_API_KEY (Express Mode) mới
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#78716C]" />
                  <input
                    type="password"
                    value={vertexApiKey}
                    onChange={(e) => setVertexApiKey(e.target.value)}
                    placeholder="AQ.Ab8RN... hoặc Vertex Express API key"
                    autoComplete="off"
                    className="w-full rounded-[8px] border border-[#E7E5E4] bg-white py-2 pr-3 pl-9 font-mono text-xs text-[#1C1917] placeholder:text-[#78716C] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1C1917]">
                    GCP Project ID (ADC / Enterprise)
                  </label>
                  <input
                    type="text"
                    value={vertexProjectId}
                    onChange={(e) => setVertexProjectId(e.target.value)}
                    placeholder="vd: flowforge-prod-vn"
                    className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 font-mono text-xs text-[#1C1917] placeholder:text-[#78716C] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#1C1917]">
                    Vertex Region
                  </label>
                  <select
                    value={vertexLocation}
                    onChange={(e) => setVertexLocation(e.target.value)}
                    className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 font-mono text-xs text-[#1C1917] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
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

        {/* Execution Policy, Concurrency & VN Watermark Guard */}
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
            <div className="flex items-center gap-2 border-b border-[#E7E5E4] pb-3.5">
              <Sliders className="h-4 w-4 text-[#92400E]" />
              <h2 className="font-display text-base font-normal text-[#1C1917]">
                Điều tiết Concurrency &amp; Chính sách Watermark Việt Nam
              </h2>
            </div>

            <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-3.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-semibold text-[#1C1917]">
                  Số job API song song tối đa (maxConcurrentApiJobs)
                </label>
                <span className="rounded-[4px] border border-[#92400E]/20 bg-[#FEF3C7] px-2 py-0.5 font-mono font-bold text-[#92400E] tabular-nums">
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
                className="mt-2.5 w-full accent-[#92400E]"
              />
              <div className="mt-1 flex justify-between font-mono text-[10px] text-[#78716C] tabular-nums">
                <span>1 (An toàn RPM thấp)</span>
                <span>4 (Khuyến nghị Batch Fan-Out)</span>
                <span>8 (Enterprise Tier)</span>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#1C1917]">
                Chế độ chạy mặc định cho Run mới
              </label>
              <select
                value={defaultExecutionMode}
                onChange={(e) => setDefaultExecutionMode(e.target.value as ExecutionMode)}
                className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs text-[#1C1917] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
              >
                <option value="dry_run">Dry-Run + Local FFmpeg thật (không tốn phí API)</option>
                <option value="hybrid_flow_bridge">Hybrid Google Flow Companion Bridge</option>
                <option value="live_api">Live Official API (AI Studio / Vertex AI)</option>
              </select>
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-[8px] border border-[#D97706]/30 bg-[#D97706]/10 p-3.5 transition-colors hover:border-[#D97706]/55">
              <input
                type="checkbox"
                checked={vnWatermarkStrictMode}
                onChange={(e) => setVnWatermarkStrictMode(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded-[4px] accent-[#92400E]"
              />
              <div className="text-xs">
                <div className="font-semibold text-[#92400E]">
                  Bật Chính sách Khóa Visible Watermark tại Việt Nam (VN Strict Mode)
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[#57534E]">
                  {PRICING_2026.vnVisibleWatermarkWarning}
                </p>
              </div>
            </label>
          </div>

          {/* Distribution Tokens & Webhooks */}
          <div className="space-y-4 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
            <div className="flex items-center gap-2 border-b border-[#E7E5E4] pb-3.5">
              <Webhook className="h-4 w-4 text-[#92400E]" />
              <h2 className="font-display text-base font-normal text-[#1C1917]">
                Webhook &amp; Token Phân Phối Đa Nền Tảng (Tùy chọn)
              </h2>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#1C1917]">
                  Postiz Webhook URL
                </label>
                <input
                  type="url"
                  value={postizWebhookUrl}
                  onChange={(e) => setPostizWebhookUrl(e.target.value)}
                  placeholder="https://postiz.local/api/webhook/..."
                  className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 font-mono text-xs text-[#1C1917] placeholder:text-[#78716C] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#1C1917]">
                  n8n Self-Hosted Webhook URL
                </label>
                <input
                  type="url"
                  value={n8nWebhookUrl}
                  onChange={(e) => setN8nWebhookUrl(e.target.value)}
                  placeholder="http://127.0.0.1:5678/webhook/flowforge"
                  className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 font-mono text-xs text-[#1C1917] placeholder:text-[#78716C] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[#1C1917]">
                  <span>YouTube Token</span>
                  <span className="font-mono text-[10px] font-normal text-[#78716C]">
                    {settings?.youtubeAccessTokenMasked ?? 'Chưa có'}
                  </span>
                </label>
                <input
                  type="password"
                  value={youtubeAccessToken}
                  onChange={(e) => setYoutubeAccessToken(e.target.value)}
                  placeholder="ya29..."
                  autoComplete="off"
                  className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-2 font-mono text-xs text-[#1C1917] placeholder:text-[#78716C] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[#1C1917]">
                  <span>TikTok Token</span>
                  <span className="font-mono text-[10px] font-normal text-[#78716C]">
                    {settings?.tiktokAccessTokenMasked ?? 'Chưa có'}
                  </span>
                </label>
                <input
                  type="password"
                  value={tiktokAccessToken}
                  onChange={(e) => setTiktokAccessToken(e.target.value)}
                  placeholder="act...."
                  autoComplete="off"
                  className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-2 font-mono text-xs text-[#1C1917] placeholder:text-[#78716C] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[#1C1917]">
                  <span>IG/FB Token</span>
                  <span className="font-mono text-[10px] font-normal text-[#78716C]">
                    {settings?.igAccessTokenMasked ?? 'Chưa có'}
                  </span>
                </label>
                <input
                  type="password"
                  value={igAccessToken}
                  onChange={(e) => setIgAccessToken(e.target.value)}
                  placeholder="EAAG..."
                  autoComplete="off"
                  className="w-full rounded-[8px] border border-[#E7E5E4] bg-white px-2.5 py-2 font-mono text-xs text-[#1C1917] placeholder:text-[#78716C] transition-colors hover:border-[#92400E] focus:border-[#92400E] focus:ring-2 focus:ring-[#92400E]/20 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E7E5E4] pt-3.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#15803D]">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Không cần token vẫn xuất được PublishKit.zip đầy đủ</span>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-[8px] bg-[#92400E] px-4 py-2 text-xs font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#78350F] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? 'Đang lưu...' : 'Lưu cấu hình'}</span>
              </button>
            </div>
          </div>
        </div>
      </form>

      {/* Danger Zone: Reset & Reseed */}
      <section className="rounded-[8px] border border-[#DC2626]/30 bg-[#FFFBEB] p-5 shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="font-display text-base font-normal text-[#DC2626]">
              Khôi phục dữ liệu mẫu Demo (Reset &amp; Reseed SQLite)
            </h3>
            <p className="mt-1 text-xs text-[#78716C]">
              Xóa toàn bộ các phiên chạy thử và nạp lại 6 Case Blueprints, 2 kênh mẫu (&ldquo;Sài Gòn 2099&rdquo; &amp; &ldquo;Sử Việt Điện Ảnh&rdquo;), Visual Bible và 3 Workflow chuẩn. Giữ nguyên API key cục bộ.
            </p>
          </div>
          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-[8px] border border-[#DC2626]/35 bg-[#DC2626]/10 px-3.5 py-2 text-xs font-semibold text-[#DC2626] transition-colors hover:bg-[#DC2626]/15"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Đặt lại &amp; Nạp dữ liệu mẫu</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded-[8px] border border-[#E7E5E4] bg-white px-3 py-2 text-xs font-semibold text-[#1C1917] transition-colors hover:bg-[#F5F5F4]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={() => void handleResetSeed()}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] bg-[#DC2626] px-3.5 py-2 text-xs font-semibold text-white shadow-[0_1px_3px_rgba(146,64,14,0.06)] transition-colors hover:bg-[#B91C1C] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RotateCcw className={`h-3.5 w-3.5 ${resetting ? 'animate-spin' : ''}`} />
                <span>{resetting ? 'Đang khôi phục...' : 'Xác nhận Reset Database'}</span>
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
