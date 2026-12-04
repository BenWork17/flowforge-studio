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
  Info,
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
    <div className="flex h-screen w-screen overflow-hidden bg-[#FEF3C7] text-[#1C1917]">
      {/* Left Navigation Rail */}
      <aside
        className={`flex shrink-0 flex-col border-r border-[#E7E5E4] bg-[#FFFBEB] shadow-[0_2px_8px_rgba(146,64,14,0.06)] transition-[width] duration-200 ${
          collapsed ? 'w-[68px]' : 'w-[248px]'
        }`}
      >
        {/* Brand Header */}
        <div className="flex h-13 items-center justify-between border-b border-[#E7E5E4] px-3">
          <button
            type="button"
            onClick={() => navigateTo('/cases')}
            className="flex min-w-0 items-center gap-2.5 text-left"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[#92400E] text-[#FFFBEB] shadow-[0_1px_3px_rgba(146,64,14,0.16)]">
              <Film className="h-4 w-4" />
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="font-display truncate text-[15px] leading-tight text-[#1C1917]">
                  FlowForge Studio
                </div>
                <div className="truncate font-mono text-[10px] text-[#78716C]">
                  NLE · Google Flow 2026
                </div>
              </div>
            )}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
            className="rounded-[8px] p-1.5 text-[#78716C] transition-colors hover:bg-[#FEF3C7] hover:text-[#92400E]"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-3.5">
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
                  <div className="px-2.5 pb-1 text-[11px] font-semibold tracking-wide text-[#78716C]">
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
                      className={`group relative flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left transition-colors ${
                        active
                          ? 'border border-[#92400E]/20 bg-[#92400E]/[0.08] text-[#92400E] shadow-[0_1px_3px_rgba(146,64,14,0.06)]'
                          : 'border border-transparent text-[#1C1917]/80 hover:bg-[#FEF3C7]/65 hover:text-[#1C1917]'
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? 'text-[#92400E]' : 'text-[#78716C] group-hover:text-[#92400E]'
                        }`}
                      />
                      {!collapsed && (
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`truncate text-[13px] ${
                                active ? 'font-bold' : 'font-semibold'
                              }`}
                            >
                              {item.label}
                            </span>
                            {showPausedBadge && (
                              <span className="inline-flex items-center rounded-[4px] bg-[#D97706]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#B45309] tabular-nums">
                                {pausedCount}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                      {collapsed && showPausedBadge && (
                        <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[#D97706]" />
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Bottom Environment Footnote */}
        <div className="border-t border-[#E7E5E4] p-2.5">
          {!collapsed ? (
            <div className="rounded-[8px] border border-[#E7E5E4] bg-white p-2.5 text-[11px] shadow-[0_1px_3px_rgba(146,64,14,0.06)]">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#78716C]">Động cơ thực thi</span>
                <span
                  className={`font-mono text-[10px] font-semibold ${
                    isLiveConfigured ? 'text-[#15803D]' : 'text-[#92400E]'
                  }`}
                >
                  {isLiveConfigured ? 'LIVE + DRY-RUN' : 'DRY-RUN + FFMPEG'}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[#78716C]">
                <span>Track A (AI Studio)</span>
                <span
                  className={
                    health?.tracks.geminiApiConfigured
                      ? 'font-semibold text-[#15803D]'
                      : 'text-[#78716C]'
                  }
                >
                  {health?.tracks.geminiApiConfigured ? 'Đã cấu hình' : 'Chưa nhập'}
                </span>
              </div>
              <div className="mt-0.5 flex items-center justify-between text-[#78716C]">
                <span>Track B (Vertex Veo)</span>
                <span
                  className={
                    health?.tracks.vertexApiConfigured
                      ? 'font-semibold text-[#15803D]'
                      : 'text-[#78716C]'
                  }
                >
                  {health?.tracks.vertexApiConfigured ? 'Đã cấu hình' : 'Chưa nhập'}
                </span>
              </div>
            </div>
          ) : (
            <div className="flex justify-center">
              <div
                title={isLiveConfigured ? 'Live API đã cấu hình' : 'Dry-Run + Local FFmpeg'}
                className={`h-2.5 w-2.5 rounded-full ${
                  isLiveConfigured ? 'bg-[#16A34A]' : 'bg-[#92400E]'
                }`}
              />
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Status Bar */}
        <header className="flex h-13 shrink-0 items-center justify-between gap-4 border-b border-[#E7E5E4] bg-[#FFFBEB] px-5 shadow-[0_1px_3px_rgba(146,64,14,0.05)]">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2.5">
              <h1 className="font-display truncate text-[16px] text-[#1C1917]">{meta.title}</h1>
              <span className="hidden truncate text-xs text-[#78716C] xl:inline">
                {meta.subtitle}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Dry-Run vs Live pill */}
            <button
              type="button"
              onClick={() => navigateTo('/settings')}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border px-2.5 py-1 text-xs font-semibold transition-colors ${
                isLiveConfigured
                  ? 'border-[#16A34A]/30 bg-[#16A34A]/10 text-[#15803D] hover:bg-[#16A34A]/15'
                  : 'border-[#92400E]/25 bg-[#FEF3C7] text-[#92400E] hover:bg-[#92400E]/10'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              <span>{isLiveConfigured ? 'Live API sẵn sàng' : 'Chế độ Dry-Run'}</span>
            </button>

            {/* FFmpeg Health Badge (Sparing Sage positive accent + accessible dark olive ink) */}
            <button
              type="button"
              onClick={() => navigateTo('/settings')}
              className={`hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border px-2.5 py-1 font-mono text-[11px] font-semibold transition-colors sm:inline-flex ${
                health?.ffmpegAvailable
                  ? 'border-[#84CC16]/40 bg-[#84CC16]/18 text-[#3F6212] hover:bg-[#84CC16]/25'
                  : 'border-[#D97706]/30 bg-[#D97706]/12 text-[#B45309] hover:bg-[#D97706]/18'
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
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border px-2.5 py-1 text-xs font-semibold transition-colors ${
                pausedCount > 0
                  ? 'border-[#D97706]/40 bg-[#D97706]/12 text-[#B45309] hover:bg-[#D97706]/20'
                  : 'border-[#E7E5E4] bg-white text-[#78716C] hover:border-[#92400E]/35 hover:text-[#1C1917]'
              }`}
            >
              {pausedCount > 0 ? (
                <AlertTriangle className="h-3.5 w-3.5 text-[#D97706]" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" />
              )}
              <span className="tabular-nums">
                {pausedCount > 0 ? `${pausedCount} chờ duyệt Gate/Bridge` : '0 chờ duyệt'}
              </span>
            </button>
          </div>
        </header>

        {/* Page Body (Dominant Warm Cream #FEF3C7 base) */}
        <main
          className={`relative min-h-0 flex-1 bg-[#FEF3C7] ${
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
                ? 'border-[#16A34A]/35 bg-white text-[#1C1917]'
                : toast.tone === 'warning'
                  ? 'border-[#D97706]/40 bg-[#FFFBEB] text-[#1C1917]'
                  : toast.tone === 'error'
                    ? 'border-[#DC2626]/40 bg-white text-[#1C1917]'
                    : 'border-[#0284C7]/35 bg-white text-[#1C1917]';
            return (
              <div
                key={toast.id}
                className={`pointer-events-auto flex items-start gap-2.5 rounded-[12px] border px-3.5 py-3 shadow-[0_8px_32px_rgba(146,64,14,0.14)] ${toneStyles}`}
              >
                {toast.tone === 'error' ? (
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" />
                ) : toast.tone === 'warning' ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                ) : toast.tone === 'success' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#16A34A]" />
                ) : (
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0284C7]" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-[#1C1917]">{toast.title}</div>
                  {toast.description && (
                    <div className="mt-0.5 text-[11px] text-[#78716C]">{toast.description}</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  className="rounded-[6px] p-0.5 text-[#78716C] transition-colors hover:bg-[#F5F5F4] hover:text-[#1C1917]"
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
