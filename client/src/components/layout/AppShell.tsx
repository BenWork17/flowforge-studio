import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clapperboard,
  Compass,
  Cpu,
  Film,
  GitBranch,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Send,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react';
import { type AppRoutePath, navigateTo, useRoute } from '@/lib/router';
import { useStudioStore } from '@/lib/store';

interface NavItem {
  path: AppRoutePath;
  label: string;
  shortDesc: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'workflow' | 'production' | 'delivery' | 'system';
}

const NAV_ITEMS: NavItem[] = [
  {
    path: '/cases',
    label: 'Case Blueprints',
    shortDesc: 'Chọn bài toán C1–C6 & tính kinh tế',
    icon: Compass,
    group: 'workflow',
  },
  {
    path: '/studio',
    label: 'Flow Studio',
    shortDesc: 'Canvas 15 node & xuất n8n JSON',
    icon: GitBranch,
    group: 'workflow',
  },
  {
    path: '/channels',
    label: 'Kênh & Series',
    shortDesc: 'State Graph, Hook Doctor & Anti-Slop',
    icon: Layers,
    group: 'production',
  },
  {
    path: '/bible',
    label: 'Visual Bible',
    shortDesc: 'Tài sản khóa & cắt Contact Sheet',
    icon: BookOpen,
    group: 'production',
  },
  {
    path: '/bridge',
    label: 'Flow Bridge & QA',
    shortDesc: 'Hàng đợi paused_human & duyệt Take',
    icon: Clapperboard,
    group: 'delivery',
  },
  {
    path: '/distribution',
    label: 'Phân Phối & Chi Phí',
    shortDesc: 'Master Video, Compliance & Post-Mortem',
    icon: Send,
    group: 'delivery',
  },
  {
    path: '/settings',
    label: 'Cài Đặt & Chẩn Đoán',
    shortDesc: 'AI Studio / Vertex & FFmpeg',
    icon: Settings,
    group: 'system',
  },
];

const ROUTE_TITLES: Record<AppRoutePath, { title: string; subtitle: string }> = {
  '/cases': {
    title: 'Thư Viện 6 Pure Expert Case Blueprints',
    subtitle: 'Smart Advisor, mô phỏng kinh tế Re-roll & khởi tạo DAG thuần khiết theo bài toán',
  },
  '/studio': {
    title: 'FlowForge DAG Studio',
    subtitle: 'Điều phối 15 node kiểu n8n, kiểm tra tiền bay Veo/FTC & luồng SSE trực tiếp',
  },
  '/channels': {
    title: 'Quản Trị Kênh, Series & Sổ Cái Cốt Truyện',
    subtitle: 'State[N-1] → State[N], 3-Second Hook Doctor & Anti-Slop N-gram',
  },
  '/bible': {
    title: 'Visual Bible & Contact Sheet Slicer',
    subtitle: 'Khóa nhân vật, Product Plate & cắt lưới 2x2 / 3x3 bằng FFmpeg local',
  },
  '/bridge': {
    title: 'Google Flow Companion Bridge & Continuity QA',
    subtitle: 'Hàng đợi tạm dừng an toàn ToS, trích last_frame.png & kiểm định 5 trục trung thực',
  },
  '/distribution': {
    title: 'Hậu Kỳ Master, Phân Phối Đa Nền Tảng & Post-Mortem',
    subtitle: 'Phát MasterVideo.mp4, khóa YouTube private, FTC/AI disclosure & vòng lặp Tập N+1',
  },
  '/settings': {
    title: 'Cài Đặt Credential & Chẩn Đoán Hệ Thống',
    subtitle: 'Tách biệt AI Studio (Gemini Omni) và Vertex AI GA (Veo 3.1), kiểm tra FFmpeg & SQLite WAL',
  },
};

interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps): React.ReactElement {
  const route = useRoute();
  const [collapsed, setCollapsed] = useState(false);

  const health = useStudioStore((s) => s.health);
  const settings = useStudioStore((s) => s.settings);
  const bridgeQueue = useStudioStore((s) => s.bridgeQueue);
  const toasts = useStudioStore((s) => s.toasts);
  const dismissToast = useStudioStore((s) => s.dismissToast);
  const bootstrap = useStudioStore((s) => s.bootstrap);
  const refreshBridgeQueue = useStudioStore((s) => s.refreshBridgeQueue);
  const refreshSystemStatus = useStudioStore((s) => s.refreshSystemStatus);

  useEffect(() => {
    void bootstrap();
    const timer = window.setInterval(() => {
      void refreshBridgeQueue();
      void refreshSystemStatus();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [bootstrap, refreshBridgeQueue, refreshSystemStatus]);

  const pausedCount = bridgeQueue.length;
  const isLiveConfigured = Boolean(
    health?.tracks.geminiApiConfigured ||
      health?.tracks.vertexApiConfigured ||
      settings?.geminiApiConfigured ||
      settings?.vertexApiConfigured,
  );
  const meta = ROUTE_TITLES[route.path];

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#080A0F] text-[#EEF2F7]">
      {/* Left Navigation Rail */}
      <aside
        className={`flex shrink-0 flex-col border-r border-[#1E2636] bg-[#0B0E14] transition-[width] duration-200 ${
          collapsed ? 'w-[68px]' : 'w-[244px]'
        }`}
      >
        {/* Brand Header */}
        <div className="flex h-12 items-center justify-between border-b border-[#1E2636] px-3">
          <button
            type="button"
            onClick={() => navigateTo('/cases')}
            className="flex min-w-0 items-center gap-2.5 text-left"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-500/40 bg-cyan-500/10 text-cyan-300">
              <Film className="h-4 w-4" />
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold tracking-tight text-slate-100">
                  FlowForge Studio
                </div>
                <div className="truncate font-mono text-[10px] text-slate-400">
                  NLE · Google Flow 2026
                </div>
              </div>
            )}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
            className="rounded-md p-1.5 text-slate-400 hover:bg-[#171E2C] hover:text-slate-100"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-3">
          {(
            [
              { id: 'workflow', label: 'Thiết kế & Điều phối' },
              { id: 'production', label: 'Nội dung & Liên tục' },
              { id: 'delivery', label: 'Duyệt & Phân phối' },
              { id: 'system', label: 'Hệ thống' },
            ] as const
          ).map((section) => {
            const items = NAV_ITEMS.filter((item) => item.group === section.id);
            return (
              <div key={section.id} className="space-y-1">
                {!collapsed && (
                  <div className="px-2 pb-1 text-[11px] font-medium text-slate-500">
                    {section.label}
                  </div>
                )}
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = route.path === item.path;
                  const showPausedBadge = item.path === '/bridge' && pausedCount > 0;
                  return (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => navigateTo(item.path)}
                      title={collapsed ? `${item.label} — ${item.shortDesc}` : undefined}
                      className={`group flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                        active
                          ? 'border border-cyan-500/35 bg-cyan-500/12 text-cyan-100'
                          : 'border border-transparent text-slate-400 hover:bg-[#141A26] hover:text-slate-100'
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? 'text-cyan-300' : 'text-slate-400 group-hover:text-slate-200'
                        }`}
                      />
                      {!collapsed && (
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[13px] font-medium">{item.label}</span>
                            {showPausedBadge && (
                              <span className="inline-flex items-center rounded-full bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300 tabular-nums">
                                {pausedCount}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                      {collapsed && showPausedBadge && (
                        <span className="absolute right-2 h-2 w-2 rounded-full bg-amber-400" />
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Bottom Environment Footnote */}
        <div className="border-t border-[#1E2636] p-2.5">
          {!collapsed ? (
            <div className="rounded-lg border border-[#1F2736] bg-[#0F131C] p-2.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Động cơ thực thi</span>
                <span
                  className={`font-mono text-[10px] font-semibold ${
                    isLiveConfigured ? 'text-emerald-400' : 'text-cyan-300'
                  }`}
                >
                  {isLiveConfigured ? 'LIVE + DRY-RUN' : 'DRY-RUN + FFMPEG'}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-slate-500">
                <span>Track A (AI Studio)</span>
                <span className={health?.tracks.geminiApiConfigured ? 'text-emerald-400' : 'text-slate-500'}>
                  {health?.tracks.geminiApiConfigured ? 'Đã cấu hình' : 'Chưa nhập'}
                </span>
              </div>
              <div className="mt-0.5 flex items-center justify-between text-slate-500">
                <span>Track B (Vertex Veo)</span>
                <span className={health?.tracks.vertexApiConfigured ? 'text-emerald-400' : 'text-slate-500'}>
                  {health?.tracks.vertexApiConfigured ? 'Đã cấu hình' : 'Chưa nhập'}
                </span>
              </div>
            </div>
          ) : (
            <div className="flex justify-center">
              <div
                title={isLiveConfigured ? 'Live API đã cấu hình' : 'Dry-Run + Local FFmpeg'}
                className={`h-2.5 w-2.5 rounded-full ${
                  isLiveConfigured ? 'bg-emerald-400' : 'bg-cyan-400'
                }`}
              />
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Status Bar */}
        <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[#1E2636] bg-[#0B0E14]/95 px-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="truncate text-sm font-semibold text-slate-100">{meta.title}</h1>
              <span className="hidden truncate text-xs text-slate-500 xl:inline">
                {meta.subtitle}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Dry-Run vs Live pill */}
            <button
              type="button"
              onClick={() => navigateTo('/settings')}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                isLiveConfigured
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                  : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/15'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              <span>{isLiveConfigured ? 'Live API sẵn sàng' : 'Chế độ Dry-Run'}</span>
            </button>

            {/* FFmpeg Health Badge */}
            <button
              type="button"
              onClick={() => navigateTo('/settings')}
              className={`hidden items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[11px] sm:inline-flex ${
                health?.ffmpegAvailable
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
              }`}
              title={health?.ffmpegVersion ?? 'Kiểm tra trạng thái FFmpeg'}
            >
              <Cpu className="h-3.5 w-3.5" />
              <span>
                {health?.ffmpegAvailable
                  ? `FFmpeg ${health.ffmpegVersion?.match(/\d+\.\d+(\.\d+)?/)?.[0] ?? 'OK'}`
                  : 'FFmpeg kiểm tra...'}
              </span>
            </button>

            {/* Active paused_human alerts */}
            <button
              type="button"
              onClick={() => navigateTo('/bridge')}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                pausedCount > 0
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                  : 'border-[#242E42] bg-[#121722] text-slate-400 hover:text-slate-200'
              }`}
            >
              {pausedCount > 0 ? (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              )}
              <span className="tabular-nums">
                {pausedCount > 0 ? `${pausedCount} chờ duyệt Gate/Bridge` : '0 chờ duyệt'}
              </span>
            </button>
          </div>
        </header>

        {/* Page Body */}
        <main
          className={`relative min-h-0 flex-1 bg-[#080A0F] ${
            route.path === '/studio' ? 'flex flex-col overflow-hidden' : 'overflow-auto'
          }`}
        >
          {children}
        </main>
      </div>

      {/* Toast Viewport */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-88 max-w-[calc(100vw-2rem)] flex-col gap-2">
          {toasts.map((toast) => {
            const toneStyles =
              toast.tone === 'success'
                ? 'border-emerald-500/40 bg-[#0F1B18] text-emerald-100'
                : toast.tone === 'warning'
                  ? 'border-amber-500/40 bg-[#1D170E] text-amber-100'
                  : toast.tone === 'error'
                    ? 'border-rose-500/45 bg-[#1F1015] text-rose-100'
                    : 'border-cyan-500/40 bg-[#0F1722] text-cyan-100';
            return (
              <div
                key={toast.id}
                className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-3 shadow-2xl ${toneStyles}`}
              >
                {toast.tone === 'error' ? (
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                ) : toast.tone === 'warning' ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                ) : (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold">{toast.title}</div>
                  {toast.description && (
                    <div className="mt-0.5 text-[11px] opacity-80">{toast.description}</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  className="rounded p-0.5 opacity-60 hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
