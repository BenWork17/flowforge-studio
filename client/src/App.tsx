import React, { Suspense, lazy } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import { useRoute } from '@/lib/router';

const AutopilotPage = lazy(() =>
  import('@/pages/AutopilotPage').then((m) => ({ default: m.AutopilotPage })),
);
const ExplainerPage = lazy(() =>
  import('@/pages/ExplainerPage').then((m) => {
    const mod = m as unknown as {
      ExplainerPage?: React.ComponentType;
      default?: React.ComponentType;
    };
    return { default: mod.ExplainerPage ?? (mod.default as React.ComponentType) };
  }),
);
const BridgeQaPage = lazy(() =>
  import('@/pages/BridgeQaPage').then((m) => ({ default: m.BridgeQaPage })),
);
const LibraryPage = lazy(() =>
  import('@/pages/LibraryPage').then((m) => ({ default: m.LibraryPage })),
);
const SettingsPage = lazy(() =>
  import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const StudioPage = lazy(() =>
  import('@/pages/StudioPage').then((m) => ({ default: m.StudioPage })),
);
const CasesPage = lazy(() =>
  import('@/pages/CasesPage').then((m) => ({ default: m.CasesPage })),
);

function RouteLoader(): React.ReactElement {
  return (
    <div className="flex h-full w-full items-center justify-center p-10 text-[15px] font-medium text-[#475569]">
      <div className="glass-card flex items-center gap-3 px-5 py-3.5">
        <span className="pulse-dot-orange h-2.5 w-2.5 rounded-full bg-[#FF5A1F]" />
        <span className="font-semibold text-[#0F172A]">Đang tải màn hình Studio...</span>
      </div>
    </div>
  );
}

export function App(): React.ReactElement {
  const route = useRoute();

  const renderPage = (): React.ReactElement => {
    switch (route.path) {
      case '/autopilot':
        return <AutopilotPage />;
      case '/explainer':
        return <ExplainerPage />;
      case '/bridge':
        return <BridgeQaPage />;
      case '/distribution':
        return <BridgeQaPage initialTab="publish" />;
      case '/library':
        return <LibraryPage />;
      case '/channels':
        return <LibraryPage initialTab="episodes" />;
      case '/bible':
        return <LibraryPage initialTab="bible" />;
      case '/studio':
        return <StudioPage />;
      case '/cases':
        return <CasesPage />;
      case '/settings':
        return <SettingsPage />;
      default:
        return <AutopilotPage />;
    }
  };

  return (
    <AppShell>
      <Suspense fallback={<RouteLoader />}>{renderPage()}</Suspense>
    </AppShell>
  );
}

export default App;
