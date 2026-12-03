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
    <div className="mx-auto max-w-6xl space-y-6 p-5">
      {/* Top Advisory Banner: Dual Track Separation */}
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/8 p-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div className="space-y-1 text-xs leading-relaxed text-amber-100/90">
            <div className="font-semibold text-amber-200">
              Kiến trúc tách bạch 2 đường Credential (T12/2026 — Đã xác minh ngừng veo-3.1-preview trên AI Studio)
            </div>
            <p>
              Toàn bộ <code className="font-mono text-amber-200">veo-3.1-*-preview</code> trên Gemini Developer API đã ngừng hoạt động từ 22/10/2026. FlowForge Studio tách riêng{' '}
              <strong className="text-white">Đường A (AI Studio: GEMINI_API_KEY)</strong> cho Gemini Omni 1.2 Flash, Standalone Upscaling, Nano Banana, Lyria 3.5 &amp; TTS và{' '}
              <strong className="text-white">Đường B (Vertex AI GA: VERTEX_API_KEY / GCP Project)</strong> cho Veo 3.1 Lite/Fast/Standard.
            </p>
          </div>
        </div>
      </div>

      {/* System Diagnostics Strip */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="studio-card rounded-xl p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5 text-cyan-400" /> FFmpeg Local
            </span>
            <span
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                health?.ffmpegAvailable
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-rose-500/15 text-rose-300'
              }`}
            >
              {health?.ffmpegAvailable ? 'SẴN SÀNG' : 'THIẾU'}
            </span>
          </div>
          <div className="mt-2 truncate font-mono text-xs text-slate-200">
            {health?.ffmpegVersion ?? 'Chưa phát hiện phiên bản'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Dùng execFile an toàn (không shell interpolation)
          </div>
        </div>

        <div className="studio-card rounded-xl p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="flex items-center gap-1.5">
              <Database className="h-3.5 w-3.5 text-violet-400" /> SQLite Built-in
            </span>
            <span
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                health?.sqliteWalMode
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {health?.sqliteWalMode ? 'WAL BẬT' : 'CHỜ KIỂM TRA'}
            </span>
          </div>
          <div className="mt-2 font-mono text-xs text-slate-200">
            Node {health?.nodeVersion ?? 'v24+'} · node:sqlite
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Checkpoint DAG bền vững qua khởi động lại server
          </div>
        </div>

        <div className="studio-card rounded-xl p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="flex items-center gap-1.5">
              <FolderSearch className="h-3.5 w-3.5 text-amber-400" /> Watch-Folder Inbox
            </span>
            <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-300">
              750ms DEBOUNCE
            </span>
          </div>
          <div className="mt-2 truncate font-mono text-xs text-slate-200" title={settings?.watchFolderPath}>
            {settings?.watchFolderPath ?? health?.watchFolderPath ?? 'data/flow-inbox'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Lọc tệp tải dở .crdownload / .part / .tmp
          </div>
        </div>

        <div className="studio-card rounded-xl p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" /> Bảo mật Secret
            </span>
            <button
              type="button"
              onClick={() => void loadData()}
              className="rounded p-1 text-slate-400 hover:bg-[#1B2333] hover:text-slate-100"
              title="Làm mới chẩn đoán"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <div className="mt-2 font-mono text-xs text-slate-200">data/secrets.local.json</div>
          <div className="mt-1 text-[11px] text-slate-500">
            Đã .gitignore tuyệt đối · Chỉ hiển thị chuỗi mask
          </div>
        </div>
      </section>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Track A & Track B Side-by-Side */}
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Path A: AI Studio */}
          <div className="studio-panel rounded-xl p-5">
            <div className="flex items-center justify-between gap-2 border-b border-[#1E2636] pb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-cyan-500/15 font-mono text-xs font-bold text-cyan-300">
                  A
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Đường A — Google AI Studio (Gemini Developer API)
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    Omni 1.2 Flash, Standalone Upscaling, Nano Banana, Lyria 3.5, Gemini 3.8 TTS, Vision QA &amp; YT #14
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                  settings?.geminiApiConfigured
                    ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border border-slate-700 bg-slate-800/70 text-slate-400'
                }`}
              >
                {settings?.geminiApiConfigured ? 'CONFIGURED' : 'CHƯA CẤU HÌNH'}
              </span>
            </div>

            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between rounded-lg border border-[#1E2636] bg-[#090C12] px-3 py-2 text-xs">
                <span className="text-slate-400">Trạng thái GEMINI_API_KEY hiện tại</span>
                <span className="font-mono text-cyan-300">
                  {settings?.geminiApiConfigured
                    ? settings.geminiApiKeyMasked ?? '••••••'
                    : 'Chưa nhập (chạy Dry-Run)'}
                </span>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Cập nhật GEMINI_API_KEY mới (để trống nếu giữ nguyên)
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-500" />
                  <input
                    type="password"
                    value={geminiApiKey}
                    onChange={(e) => setGeminiApiKey(e.target.value)}
                    placeholder="AIzaSy... (Paid Tier AI Studio)"
                    autoComplete="off"
                    className="w-full rounded-lg border border-[#253045] bg-[#0A0D13] py-2 pr-3 pl-9 font-mono text-xs text-slate-100 placeholder:text-slate-600"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-[#1E2636] bg-[#0B0F17] p-3 text-[11px] text-slate-400">
                <div className="font-medium text-slate-300">Model &amp; Hạn mức Đường A:</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  <li>
                    <code className="font-mono text-cyan-300">gemini-omni-1.2-flash</code> qua Interactions API (tối đa 6 ảnh ref, 360p $0.023/s → 4K $0.209/s)
                  </li>
                  <li>
                    Mở khóa chế độ Live cho Vision Continuity QA (`/bridge`) và phân tích YouTube URL (`#14`)
                  </li>
                </ul>
              </div>
            </div>
          </div>

          {/* Path B: Vertex AI GA */}
          <div className="studio-panel rounded-xl p-5">
            <div className="flex items-center justify-between gap-2 border-b border-[#1E2636] pb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/15 font-mono text-xs font-bold text-emerald-300">
                  B
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Đường B — Vertex AI GA (Veo 3.1 Production)
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    veo-3.1-lite / fast / generate-001 sạch visible watermark tại Việt Nam
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                  settings?.vertexApiConfigured
                    ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border border-slate-700 bg-slate-800/70 text-slate-400'
                }`}
              >
                {settings?.vertexApiConfigured ? 'CONFIGURED' : 'CHƯA CẤU HÌNH'}
              </span>
            </div>

            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between rounded-lg border border-[#1E2636] bg-[#090C12] px-3 py-2 text-xs">
                <span className="text-slate-400">Trạng thái VERTEX_API_KEY hiện tại</span>
                <span className="font-mono text-emerald-300">
                  {settings?.vertexApiConfigured
                    ? settings.vertexApiKeyMasked ?? '••••••'
                    : 'Chưa nhập (chạy Dry-Run)'}
                </span>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Cập nhật VERTEX_API_KEY (Express Mode) mới
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-500" />
                  <input
                    type="password"
                    value={vertexApiKey}
                    onChange={(e) => setVertexApiKey(e.target.value)}
                    placeholder="AQ.Ab8RN... hoặc Vertex Express API key"
                    autoComplete="off"
                    className="w-full rounded-lg border border-[#253045] bg-[#0A0D13] py-2 pr-3 pl-9 font-mono text-xs text-slate-100 placeholder:text-slate-600"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    GCP Project ID (ADC / Enterprise)
                  </label>
                  <input
                    type="text"
                    value={vertexProjectId}
                    onChange={(e) => setVertexProjectId(e.target.value)}
                    placeholder="vd: flowforge-prod-vn"
                    className="w-full rounded-lg border border-[#253045] bg-[#0A0D13] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Vertex Region
                  </label>
                  <select
                    value={vertexLocation}
                    onChange={(e) => setVertexLocation(e.target.value)}
                    className="w-full rounded-lg border border-[#253045] bg-[#0A0D13] px-3 py-2 font-mono text-xs text-slate-100"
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
          <div className="studio-panel rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-[#1E2636] pb-3">
              <Sliders className="h-4 w-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-slate-100">
                Điều tiết Concurrency &amp; Chính sách Watermark Việt Nam
              </h2>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs">
                <label className="font-medium text-slate-300">
                  Số job API song song tối đa (maxConcurrentApiJobs)
                </label>
                <span className="rounded bg-cyan-500/15 px-2 py-0.5 font-mono font-semibold text-cyan-300 tabular-nums">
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
                className="mt-2 w-full accent-cyan-400"
              />
              <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500">
                <span>1 (An toàn RPM thấp)</span>
                <span>4 (Khuyến nghị Batch Fan-Out)</span>
                <span>8 (Enterprise Tier)</span>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Chế độ chạy mặc định cho Run mới
              </label>
              <select
                value={defaultExecutionMode}
                onChange={(e) => setDefaultExecutionMode(e.target.value as ExecutionMode)}
                className="w-full rounded-lg border border-[#253045] bg-[#0A0D13] px-3 py-2 text-xs text-slate-100"
              >
                <option value="dry_run">Dry-Run + Local FFmpeg thật (không tốn phí API)</option>
                <option value="hybrid_flow_bridge">Hybrid Google Flow Companion Bridge</option>
                <option value="live_api">Live Official API (AI Studio / Vertex AI)</option>
              </select>
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/6 p-3">
              <input
                type="checkbox"
                checked={vnWatermarkStrictMode}
                onChange={(e) => setVnWatermarkStrictMode(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-amber-400"
              />
              <div className="text-xs">
                <div className="font-semibold text-amber-200">
                  Bật Chính sách Khóa Visible Watermark tại Việt Nam (VN Strict Mode)
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-amber-100/75">
                  {PRICING_2026.vnVisibleWatermarkWarning}
                </p>
              </div>
            </label>
          </div>

          {/* Distribution Tokens & Webhooks */}
          <div className="studio-panel rounded-xl p-5 space-y-3.5">
            <div className="flex items-center gap-2 border-b border-[#1E2636] pb-3">
              <Webhook className="h-4 w-4 text-violet-400" />
              <h2 className="text-sm font-semibold text-slate-100">
                Webhook &amp; Token Phân Phối Đa Nền Tảng (Tùy chọn)
              </h2>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Postiz Webhook URL
                </label>
                <input
                  type="url"
                  value={postizWebhookUrl}
                  onChange={(e) => setPostizWebhookUrl(e.target.value)}
                  placeholder="https://postiz.local/api/webhook/..."
                  className="w-full rounded-lg border border-[#253045] bg-[#0A0D13] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  n8n Self-Hosted Webhook URL
                </label>
                <input
                  type="url"
                  value={n8nWebhookUrl}
                  onChange={(e) => setN8nWebhookUrl(e.target.value)}
                  placeholder="http://127.0.0.1:5678/webhook/flowforge"
                  className="w-full rounded-lg border border-[#253045] bg-[#0A0D13] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 flex items-center justify-between text-[11px] text-slate-300">
                  <span>YouTube Token</span>
                  <span className="font-mono text-[10px] text-slate-500">
                    {settings?.youtubeAccessTokenMasked ?? 'Chưa có'}
                  </span>
                </label>
                <input
                  type="password"
                  value={youtubeAccessToken}
                  onChange={(e) => setYoutubeAccessToken(e.target.value)}
                  placeholder="ya29..."
                  autoComplete="off"
                  className="w-full rounded-lg border border-[#253045] bg-[#0A0D13] px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600"
                />
              </div>
              <div>
                <label className="mb-1 flex items-center justify-between text-[11px] text-slate-300">
                  <span>TikTok Token</span>
                  <span className="font-mono text-[10px] text-slate-500">
                    {settings?.tiktokAccessTokenMasked ?? 'Chưa có'}
                  </span>
                </label>
                <input
                  type="password"
                  value={tiktokAccessToken}
                  onChange={(e) => setTiktokAccessToken(e.target.value)}
                  placeholder="act...."
                  autoComplete="off"
                  className="w-full rounded-lg border border-[#253045] bg-[#0A0D13] px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600"
                />
              </div>
              <div>
                <label className="mb-1 flex items-center justify-between text-[11px] text-slate-300">
                  <span>IG/FB Token</span>
                  <span className="font-mono text-[10px] text-slate-500">
                    {settings?.igAccessTokenMasked ?? 'Chưa có'}
                  </span>
                </label>
                <input
                  type="password"
                  value={igAccessToken}
                  onChange={(e) => setIgAccessToken(e.target.value)}
                  placeholder="EAAG..."
                  autoComplete="off"
                  className="w-full rounded-lg border border-[#253045] bg-[#0A0D13] px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-300/90">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Không cần token vẫn xuất được PublishKit.zip đầy đủ</span>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-cyan-400 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? 'Đang lưu...' : 'Lưu cấu hình'}</span>
              </button>
            </div>
          </div>
        </div>
      </form>

      {/* Danger Zone: Reset & Reseed */}
      <section className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-rose-200">
              Khôi phục dữ liệu mẫu Demo (Reset &amp; Reseed SQLite)
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Xóa toàn bộ các phiên chạy thử và nạp lại 6 Case Blueprints, 2 kênh mẫu (&ldquo;Sài Gòn 2099&rdquo; &amp; &ldquo;Sử Việt Điện Ảnh&rdquo;), Visual Bible và 3 Workflow chuẩn. Giữ nguyên API key cục bộ.
            </p>
          </div>
          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/20"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Đặt lại &amp; Nạp dữ liệu mẫu</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded-lg border border-[#2A354B] bg-[#141A26] px-3 py-2 text-xs text-slate-300 hover:text-white"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={() => void handleResetSeed()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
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
