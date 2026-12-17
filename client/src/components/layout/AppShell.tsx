import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Compass,
  Film,
  FolderKanban,
  GitBranch,
  Info,
  MonitorPlay,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  Settings,
  ShieldAlert,
  Sparkles,
  Wrench,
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
  matchPaths?: AppRoutePath[];
}

const PRIMARY_NAV: NavItem[] = [
  {
    path: '/autopilot',
    label: 'AI Tạo Phim',
    shortDesc: 'Ý tưởng → Kịch bản, Nhân vật & đẩy Google Flow',
    icon: Sparkles,
  },
  {
    path: '/explainer',
    label: 'Explainer 60fps',
    shortDesc: 'Video kiến thức, sơ đồ & biểu đồ 60fps ($0 phí API)',
    icon: MonitorPlay,
  },
  {
    path: '/bridge',
    label: 'Dựng & Xuất Phim',
    shortDesc: 'Duyệt Take, Vision QA, Hậu kỳ NLE & PublishKit',
    icon: Clapperboard,
    matchPaths: ['/bridge', '/distribution'],
  },
  {
    path: '/library',
    label: 'Dự Án & Nhân Vật',
    shortDesc: 'Kênh, Tập phim & Visual Bible nhân vật',
    icon: FolderKanban,
    matchPaths: ['/library', '/channels', '/bible'],
  },
  {
    path: '/settings',
    label: 'Cài Đặt',
    shortDesc: 'Chrome Extension, Gemini API Key & Tùy chọn',
    icon: Settings,
  },
];

const ADVANCED_NAV: NavItem[] = [
  {
    path: '/studio',
    label: 'Flow Studio (DAG)',
    shortDesc: 'Canvas 15 node & xuất n8n JSON',
    icon: GitBranch,
  },
  {
    path: '/cases',
    label: 'Case Blueprints',
    shortDesc: '6 bài toán C1–C6 & tính kinh tế',
    icon: Compass,
  },
];

const ROUTE_TITLES: Record<AppRoutePath, { title: string; subtitle: string }> = {
  '/autopilot': {
    title: 'AI Tạo Phim',
    subtitle: 'Ý tưởng → Nhân vật, Kịch bản, Prompt sạch → Đẩy thẳng Google Flow',
  },
  '/explainer': {
    title: 'Explainer 60fps',
    subtitle: 'Motion graphics 60fps ($0 phí API) — Preview trực tiếp, xuất MP4 hoặc chèn vào cảnh phim',
  },
  '/bridge': {
    title: 'Dựng & Xuất Phim',
    subtitle: 'Duyệt Take, Vision QA, ghép NLE (TTS/BGM/Phụ đề) & xuất PublishKit.zip',
  },
  '/distribution': {
    title: 'Dựng & Xuất Phim',
    subtitle: 'Xuất bản MasterVideo, kiểm tra Compliance VN & đóng gói PublishKit.zip',
  },
  '/library': {
    title: 'Dự Án & Nhân Vật',
    subtitle: 'Quản lý Kênh, Tập phim (State[N-1] → State[N]) & Visual Bible nhân vật',
  },
  '/channels': {
    title: 'Dự Án & Nhân Vật',
    subtitle: 'Kênh, Series, Tập phim & tạo nối tiếp Tập N+1',
  },
  '/bible': {
    title: 'Dự Án & Nhân Vật',
    subtitle: 'Visual Bible, chân dung nhân vật & Style DNA khóa nhận diện',
  },
  '/settings': {
    title: 'Cài Đặt',
    subtitle: 'Ghép nối Chrome Extension, thư mục Downloads & Gemini API Key',
  },
  '/studio': {
    title: 'Flow Studio (DAG)',
    subtitle: 'Điều phối 15 node kiểu n8n, Wait-Webhook & luồng SSE trực tiếp',
  },
  '/cases': {
    title: 'Case Blueprints',
    subtitle: '6 mô hình sản xuất C1–C6, Smart Advisor & mô phỏng chi phí',
  },
};

interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps): React.ReactElement {
  const route = useRoute();
  const [collapsed, setCollapsed] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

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
  const extConnected = Boolean(extensionStatus?.connected && !extensionStatus?.stale);
  const extArmed = Boolean(extConnected && extensionStatus?.armedState?.armed);
  const armedShotLabel = extensionStatus?.armedState?.shotCode || 'Shot';
  const isAdvancedActive = route.path === '/studio' || route.path === '/cases';
  const meta = ROUTE_TITLES[route.path];

  const renderNavButton = (item: NavItem, compact = false): React.ReactElement => {
    const Icon = item.icon;
    const active = item.matchPaths
      ? item.matchPaths.includes(route.path)
      : route.path === item.path;
    const showPausedBadge = item.path === '/bridge' && pausedCount > 0;
    return (
      <button
        key={item.path}
        type="button"
        onClick={() => navigateTo(item.path)}
        title={collapsed ? `${item.label} — ${item.shortDesc}` : item.shortDesc}
        className={`group relative flex w-full cursor-pointer items-center rounded-[10px] text-left transition-all ${
          collapsed ? 'justify-center px-2 py-3' : compact ? 'gap-2.5 px-3 py-2' : 'gap-3 px-3.5 py-2.5'
        } ${
          active
            ? 'bg-[#FFF7ED] font-semibold text-[#C2410C] shadow-[inset_3px_0_0_#FF5A1F] ring-1 ring-[#FED7AA]/85'
            : 'text-[#475569] hover:bg-[#FFF7ED]/80 hover:text-[#0F172A]'
        }`}
      >
        <Icon
          className={`h-5 w-5 shrink-0 transition-colors ${
            active ? 'text-[#EA580C]' : 'text-[#64748B] group-hover:text-[#0F172A]'
          }`}
        />
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span
                className={`truncate ${compact ? 'text-[14px]' : 'text-[15px]'} ${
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
  };

  return (
    <div className="relative h-screen min-h-screen w-screen overflow-hidden bg-[#F8FAFC] text-[#0F172A]">
      {/* Persistent Three.js WebGL WarmSilkAurora GLSL Shader Backdrop */}
      <WarmSilkAurora />

      <div className="relative z-10 flex h-full min-h-screen w-full overflow-hidden">
        {/* Left Frosted Glass Navigation Rail */}
        <aside
          className={`sidebar-glass relative z-20 flex shrink-0 flex-col transition-[width] duration-200 ease-out ${
            collapsed ? 'w-[76px]' : 'w-64 xl:w-[272px]'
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
                    Hybrid Film · 60fps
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

          {/* Flat 5-Item Primary Nav + Collapsed Advanced Accordion */}
          <nav aria-label="Điều hướng chính" className="flex-1 overflow-y-auto px-3 py-4">
            {collapsed && (
              <div className="mb-3 flex justify-center">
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

            <div className="space-y-1.5">{PRIMARY_NAV.map((item) => renderNavButton(item))}</div>

            <div className="my-4 border-t border-[#E2E8F0]/85 pt-3">
              {!collapsed ? (
                <>
                  <button
                    type="button"
                    onClick={() => setAdvancedOpen((v) => !v)}
                    aria-expanded={advancedOpen}
                    className={`flex w-full cursor-pointer items-center justify-between rounded-[9px] px-3 py-2 text-[14px] font-semibold transition-colors ${
                      isAdvancedActive
                        ? 'bg-[#FFF7ED]/90 text-[#C2410C]'
                        : 'text-[#64748B] hover:bg-[#FFF7ED]/70 hover:text-[#0F172A]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Wrench className="h-4 w-4 shrink-0" />
                      <span>Nâng cao</span>
                    </span>
                    {advancedOpen ? (
                      <ChevronDown className="h-4 w-4 shrink-0" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0" />
                    )}
                  </button>
                  {advancedOpen && (
                    <div className="mt-1.5 space-y-1 pl-2">
                      {ADVANCED_NAV.map((item) => renderNavButton(item, true))}
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-1.5">
                  {ADVANCED_NAV.map((item) => renderNavButton(item, true))}
                </div>
              )}
            </div>
          </nav>
        </aside>

        {/* Main Content Area — Full-Bleed Width */}
        <div className="relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Clean Top Frosted Status Bar */}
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
              {/* Live Chrome MV3 Flow Extension Pill */}
              <button
                type="button"
                onClick={() => navigateTo(extConnected ? '/bridge' : '/settings')}
                title={
                  extConnected
                    ? `Chrome Extension ID: ${extensionStatus?.pairedExtensionId ?? 'đã ghép nối'}`
                    : 'Mở Cài đặt để ghép nối Chrome Extension với Google Flow'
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
                <span>{extConnected ? 'Extension đã kết nối' : 'Extension chưa kết nối'}</span>
                {extArmed && (
                  <span className="rounded-[5px] border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 font-mono text-[13px] font-bold text-[#C2410C]">
                    Armed: {armedShotLabel}
                  </span>
                )}
              </button>

              {/* Pending Bridge Gate Badge — visible ONLY when pausedCount > 0 */}
              {pausedCount > 0 && (
                <button
                  type="button"
                  onClick={() => navigateTo('/bridge')}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[8px] border border-[#FDE68A] bg-[#FEFCE8] px-3.5 py-2 text-sm font-semibold text-[#B45309] transition-all hover:bg-[#FEF9C3]"
                >
                  <AlertTriangle className="h-4 w-4 text-[#F59E0B]" />
                  <span className="tabular-nums">{pausedCount} chờ duyệt</span>
                </button>
              )}
            </div>
          </header>

          {/* Page Body */}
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
