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
  Puzzle,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { type AppRoutePath, navigateTo, useRoute } from '@/lib/router';
import { useStudioStore } from '@/lib/store';
import { WarmSilkAurora } from '@/components/three/WarmSilkAurora';

interface NavItem {
  path: AppRoutePath;
  label: string;
  shortDesc: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'workflow' | 'production' | 'delivery' | 'system';
}

const NAV_ITEMS: NavItem[] = [
  {
    path: '/autopilot',
    label: 'AI Tạo Phim',
    shortDesc: 'AI lên trọn bộ kịch bản, nhân vật & đẩy Flow',
    icon: Sparkles,
    group: 'workflow',
  },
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
    shortDesc: 'Extension, Nhập Flow & duyệt Take',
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
    label: 'Cài Đặt & Extension',
    shortDesc: 'Ghép nối Flow Ext, API Fallback & FFmpeg',
    icon: Settings,
    group: 'system',
  },
];

const ROUTE_TITLES: Record<AppRoutePath, { title: string; subtitle: string }> = {
  '/autopilot': {
    title: 'AI Tạo Phim · AI Làm Dùm Từ Ý Tưởng → Google Flow',
    subtitle: 'Chọn thông số cơ bản → AI lên trọn bộ Nhân vật, Kịch bản, Prompt sạch → Can thiệp sửa từng cảnh → Đẩy thẳng Google Flow',
  },
  '/cases': {
    title: 'Thư Viện 6 Pure Expert Case Blueprints',
    subtitle: 'Google Flow-First Credits, Smart Advisor & mô phỏng kinh tế Re-roll cho C1–C6',
  },
  '/studio': {
    title: 'FlowForge DAG Studio',
    subtitle: 'Điều phối 15 node kiểu n8n cho Google Flow, Wait-Webhook & luồng SSE trực tiếp',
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
    title: 'Google Flow Companion Hub & Continuity QA',
    subtitle: 'Chrome Side-Panel Extension, Nhập Google Flow Takeout/Thư mục, last_frame.png & QA 5 trục',
  },
  '/distribution': {
    title: 'Hậu Kỳ Master, Phân Phối Đa Nền Tảng & Post-Mortem',
    subtitle: 'Phát MasterVideo.mp4, khóa YouTube private, FTC/AI disclosure & vòng lặp Tập N+1',
  },
  '/settings': {
    title: 'Cài Đặt Chrome Extension & Chẩn Đoán Hệ Thống',
    subtitle: 'Ghép nối Flow Side-Panel, thư mục Downloads cấp phép, API Fallback (AI Studio / Vertex) & FFmpeg',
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
  const extensionStatus = useStudioStore((s) => s.extensionStatus);
  const bridgeQueue = useStudioStore((s) => s.bridgeQueue);
  const toasts = useStudioStore((s) => s.toasts);
  const dismissToast = useStudioStore((s) => s.dismissToast);
  const bootstrap = useStudioStore((s) => s.bootstrap);
  const refreshBridgeQueue = useStudioStore((s) => s.refreshBridgeQueue);
  const refreshSystemStatus = useStudioStore((s) => s.refreshSystemStatus);
  const refreshExtensionStatus = useStudioStore((s) => s.refreshExtensionStatus);

  useEffect(() => {
    void bootstrap();
    const timer = window.setInterval(() => {
      void refreshBridgeQueue();
      void refreshSystemStatus();
      void refreshExtensionStatus();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [bootstrap, refreshBridgeQueue, refreshSystemStatus, refreshExtensionStatus]);

  const pausedCount = bridgeQueue.length;
  const geminiReady = Boolean(
    health?.tracks.geminiApiConfigured || settings?.geminiApiConfigured,
  );
  const vertexReady = Boolean(
    health?.tracks.vertexApiConfigured || settings?.vertexApiConfigured,
  );
  const isLiveConfigured = geminiReady || vertexReady;
  const extConnected = Boolean(extensionStatus?.connected && !extensionStatus?.stale);
  const extArmed = Boolean(extConnected && extensionStatus?.armedState?.armed);
  const armedShotLabel = extensionStatus?.armedState?.shotCode || 'Shot';
  const apiFallbackSummary =
    geminiReady && vertexReady
      ? 'A + B Sẵn sàng'
      : geminiReady
        ? 'AI Studio (A)'
        : vertexReady
          ? 'Vertex Veo (B)'
          : 'Tùy chọn';
  const meta = ROUTE_TITLES[route.path];

  return (
    <div className="relative h-screen min-h-screen w-screen overflow-hidden bg-[#F8FAFC] text-[#0F172A]">
      {/* Persistent Three.js WebGL WarmSilkAurora GLSL Shader Backdrop */}
      <WarmSilkAurora />

      <div className="relative z-10 flex h-full min-h-screen w-full overflow-hidden">
        {/* Left Frosted Glass Navigation Rail */}
        <aside
          className={`sidebar-glass relative z-20 flex shrink-0 flex-col transition-[width] duration-200 ease-out ${
            collapsed ? 'w-[76px]' : 'w-72'
          }`}
        >
        {/* Brand Header */}
        <div
          className={`flex h-16 shrink-0 items-center border-b border-[#E2E8F0]/85 ${
            collapsed ? 'justify-center gap-1 px-2' : 'justify-between px-4'
          }`}
        >
          <button
            type="button"
            onClick={() => navigateTo('/autopilot')}
            className="flex min-w-0 cursor-pointer items-center gap-3 text-left"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-gradient-to-b from-[#FF5A1F] to-[#EA580C] text-white shadow-[0_3px_10px_rgba(255,90,31,0.34)]">
              <Film className="h-5 w-5" />
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="font-display truncate text-[1.125rem] font-bold leading-tight tracking-[-0.025em] text-[#0F172A]">
                  FlowForge Studio
                </div>
                <div className="font-mono-tech truncate text-[13px] font-semibold text-[#C2410C]">
                  NLE · Google Flow 2026
                </div>
              </div>
            )}
          </button>
          {!collapsed && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              title="Thu gọn thanh bên"
              aria-label="Thu gọn thanh bên"
              className="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] p-2 text-[#C2410C] transition-colors hover:border-[#FF5A1F] hover:bg-[#FFEDD5]"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Navigation Links */}
        <nav aria-label="Điều hướng chính" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {collapsed && (
            <div className="flex justify-center pb-1">
              <button
                type="button"
                onClick={() => setCollapsed(false)}
                title="Mở rộng thanh bên"
                aria-label="Mở rộng thanh bên"
                className="inline-flex cursor-pointer items-center justify-center rounded-[8px] border border-[#FED7AA] bg-[#FFF7ED] p-2 text-[#C2410C] transition-colors hover:border-[#FF5A1F] hover:bg-[#FFEDD5]"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            </div>
          )}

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
              <div key={section.id} className="space-y-1.5">
                {!collapsed && (
                  <div className="font-mono-tech px-3 pb-1 text-[13px] font-bold uppercase tracking-[0.06em] text-[#64748B]">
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
                      className={`group relative flex w-full cursor-pointer items-center rounded-[10px] text-left transition-all ${
                        collapsed ? 'justify-center px-2 py-3' : 'gap-3 px-3.5 py-2.5'
                      } ${
                        active
                          ? 'bg-[#FFF7ED] font-semibold text-[#C2410C] shadow-[inset_3px_0_0_#FF5A1F] ring-1 ring-[#FED7AA]/85'
                          : 'text-[#475569] hover:bg-[#FFF7ED]/80 hover:text-[#0F172A]'
                      }`}
                    >
                      <Icon
                        className={`h-5 w-5 shrink-0 transition-colors ${
                          active
                            ? 'text-[#EA580C]'
                            : 'text-[#64748B] group-hover:text-[#0F172A]'
                        }`}
                      />
                      {!collapsed && (
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`truncate text-[15px] ${
                                active ? 'font-bold text-[#C2410C]' : 'font-semibold'
                              }`}
                            >
                              {item.label}
                            </span>
                            {showPausedBadge && (
                              <span className="chip-warning px-2 py-0.5 font-mono text-[13px] font-bold tabular-nums">
                                {pausedCount}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                      {collapsed && showPausedBadge && (
                        <span className="pulse-dot-orange absolute top-2 right-2 h-2.5 w-2.5 rounded-full bg-[#FF5A1F]" />
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Bottom Environment Footnote — Google Flow-First Engine Status */}
        <div className="border-t border-[#E2E8F0]/85 p-3">
          {!collapsed ? (
            <div className="sb-footer p-3.5 text-[13.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-semibold text-[#0F172A]">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                      extConnected
                        ? 'pulse-dot-green bg-[#10B981]'
                        : 'pulse-dot-orange bg-[#FF5A1F]'
                    }`}
                  />
                  <span>Google Flow</span>
                </span>
                <span
                  className={`font-mono-tech text-[13px] font-bold ${
                    extConnected ? 'text-[#047857]' : 'text-[#C2410C]'
                  }`}
                >
                  {isLiveConfigured ? 'FLOW + API' : 'FLOW-FIRST'}
                </span>
              </div>
              <div className="mt-2.5 space-y-1.5 border-t border-[#E2E8F0]/80 pt-2.5 text-[13.5px]">
                <button
                  type="button"
                  onClick={() => navigateTo(extConnected ? '/bridge' : '/settings')}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 text-left text-[#475569] transition-colors hover:text-[#0F172A]"
                >
                  <span>Extension + Bridge</span>
                  <span
                    className={
                      extConnected
                        ? 'font-semibold text-[#047857]'
                        : 'font-semibold text-[#C2410C]'
                    }
                  >
                    {extArmed
                      ? `Armed: ${armedShotLabel}`
                      : extConnected
                        ? 'Đã ghép nối'
                        : 'Chưa kết nối'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('/settings')}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 text-left text-[#475569] transition-colors hover:text-[#0F172A]"
                >
                  <span>API Fallback</span>
                  <span
                    className={
                      isLiveConfigured
                        ? 'font-semibold text-[#0369A1]'
                        : 'font-medium text-[#64748B]'
                    }
                  >
                    {apiFallbackSummary}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex justify-center py-1">
              <button
                type="button"
                onClick={() => navigateTo(extConnected ? '/bridge' : '/settings')}
                title={
                  extConnected
                    ? `Google Flow Extension · Đã ghép nối${extArmed ? ` (Armed: ${armedShotLabel})` : ''}`
                    : 'Google Flow Extension · Chưa kết nối (bấm để ghép nối)'
                }
                className="cursor-pointer rounded-full p-1"
              >
                <div
                  className={`h-3 w-3 rounded-full ${
                    extConnected
                      ? 'pulse-dot-green bg-[#10B981]'
                      : 'pulse-dot-orange bg-[#FF5A1F]'
                  }`}
                />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area — 100% Full-Bleed Width (Zero Narrow Wrappers) */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Frosted Status Bar */}
        <header className="header-glass flex h-16 shrink-0 items-center justify-between gap-4 px-6 xl:px-8">
          <div className="min-w-0 flex-1">
            <h1 className="font-display truncate text-xl font-bold leading-tight tracking-[-0.025em] text-[#0F172A]">
              {meta.title}
            </h1>
            <p className="hidden truncate text-sm font-medium text-[#475569] lg:block">
              {meta.subtitle}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {/* Live Chrome MV3 Flow Extension Status Pill */}
            <button
              type="button"
              onClick={() => navigateTo(extConnected ? '/bridge' : '/settings')}
              title={
                extConnected
                  ? `Chrome Extension ID: ${extensionStatus?.pairedExtensionId ?? 'đã ghép nối'} · Hoạt động lần cuối ${extensionStatus?.lastSeenAt ?? ''}`
                  : 'Mở Cài đặt để lấy Pairing Token ghép nối Chrome Side-Panel Extension'
              }
              className={`inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[8px] border px-3.5 py-2 text-sm font-semibold transition-all ${
                extConnected
                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857] hover:bg-[#D1FAE5]'
                  : 'border-[#E2E8F0] bg-white/90 text-[#475569] hover:border-[#FDBA74] hover:bg-[#FFF7ED] hover:text-[#C2410C]'
              }`}
            >
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  extConnected ? 'pulse-dot-green bg-[#10B981]' : 'bg-[#94A3B8]'
                }`}
              />
              <Puzzle className="h-4 w-4 shrink-0" />
              <span>
                {extConnected ? 'Flow Extension · Đã ghép nối' : 'Flow Extension · Chưa kết nối'}
              </span>
              {extArmed && (
                <span className="rounded-[5px] border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                  Armed: {armedShotLabel}
                </span>
              )}
            </button>

            {/* Optional Official API Fallback pill */}
            <button
              type="button"
              onClick={() => navigateTo('/settings')}
              className={`hidden shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[8px] border px-3.5 py-2 text-sm font-semibold transition-all 2xl:inline-flex ${
                isLiveConfigured
                  ? 'border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1] hover:bg-[#E0F2FE]'
                  : 'border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C] hover:border-[#FDBA74] hover:bg-[#FFEDD5]'
              }`}
            >
              <Activity className="h-4 w-4" />
              <span>{isLiveConfigured ? 'API Fallback sẵn sàng' : 'Flow-First + Dry-Run'}</span>
            </button>

            {/* FFmpeg Health Badge */}
            <button
              type="button"
              onClick={() => navigateTo('/settings')}
              className={`hidden shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[8px] border px-3.5 py-2 font-mono text-[13.5px] font-semibold transition-all sm:inline-flex ${
                health?.ffmpegAvailable
                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857] hover:bg-[#D1FAE5]'
                  : 'border-[#FDE68A] bg-[#FEFCE8] text-[#B45309] hover:bg-[#FEF9C3]'
              }`}
              title={health?.ffmpegVersion ?? 'Kiểm tra trạng thái FFmpeg'}
            >
              <Cpu className="h-4 w-4" />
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
              className={`inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[8px] border px-3.5 py-2 text-sm font-semibold transition-all ${
                pausedCount > 0
                  ? 'border-[#FDE68A] bg-[#FEFCE8] text-[#B45309] hover:bg-[#FEF9C3]'
                  : 'border-[#E2E8F0] bg-white/90 text-[#475569] hover:border-[#FDBA74] hover:bg-[#FFF7ED] hover:text-[#C2410C]'
              }`}
            >
              {pausedCount > 0 ? (
                <AlertTriangle className="h-4 w-4 text-[#F59E0B]" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-[#10B981]" />
              )}
              <span className="tabular-nums">
                {pausedCount > 0 ? `${pausedCount} chờ duyệt Gate/Bridge` : '0 chờ duyệt'}
              </span>
            </button>
          </div>
        </header>

        {/* Page Body — Full-Bleed w-full flex-1 min-w-0 over Three.js WarmSilkAurora */}
        <main
          className={`relative min-h-0 w-full min-w-0 flex-1 bg-transparent ${
            route.path === '/studio'
              ? 'flex flex-col overflow-hidden'
              : 'overflow-y-auto overflow-x-hidden px-6 py-6 xl:px-8'
          }`}
        >
          {children}
        </main>
      </div>
      </div>

      {/* Toast Viewport */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed right-5 bottom-5 z-50 flex w-[420px] max-w-[calc(100vw-2.5rem)] flex-col gap-2.5">
          {toasts.map((toast) => {
            const toneStyles =
              toast.tone === 'success'
                ? 'border-[#A7F3D0] bg-white/95 text-[#0F172A]'
                : toast.tone === 'warning'
                  ? 'border-[#FDE68A] bg-[#FFF7ED]/95 text-[#0F172A]'
                  : toast.tone === 'error'
                    ? 'border-[#FECACA] bg-white/95 text-[#0F172A]'
                    : 'border-[#BAE6FD] bg-white/95 text-[#0F172A]';
            return (
              <div
                key={toast.id}
                className={`pointer-events-auto flex items-start gap-3 rounded-[12px] border px-4 py-3.5 shadow-[0_12px_32px_rgba(15,23,42,0.14)] backdrop-blur-lg ${toneStyles}`}
              >
                {toast.tone === 'error' ? (
                  <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#EF4444]" />
                ) : toast.tone === 'warning' ? (
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#F59E0B]" />
                ) : toast.tone === 'success' ? (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#10B981]" />
                ) : (
                  <Info className="mt-0.5 h-5 w-5 shrink-0 text-[#0EA5E9]" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-[#0F172A]">{toast.title}</div>
                  {toast.description && (
                    <div className="mt-1 text-[13.5px] leading-snug text-[#475569]">
                      {toast.description}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  aria-label="Đóng thông báo"
                  className="cursor-pointer rounded-[6px] p-1 text-[#64748B] transition-colors hover:bg-[#FFF7ED] hover:text-[#C2410C]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
