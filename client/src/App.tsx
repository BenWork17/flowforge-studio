import React, { Suspense, lazy } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import { useRoute } from '@/lib/router';

const AutopilotPage = lazy(() =>
  import('@/pages/AutopilotPage').then((m) => ({ default: m.AutopilotPage })),
);
const CasesPage = lazy(() =>
  import('@/pages/CasesPage').then((m) => ({ default: m.CasesPage })),
);
const StudioPage = lazy(() =>
  import('@/pages/StudioPage').then((m) => ({ default: m.StudioPage })),
);
const ChannelsPage = lazy(() =>
  import('@/pages/ChannelsPage').then((m) => ({ default: m.ChannelsPage })),
);
const BiblePage = lazy(() =>
  import('@/pages/BiblePage').then((m) => ({ default: m.BiblePage })),
);
const BridgeQaPage = lazy(() =>
  import('@/pages/BridgeQaPage').then((m) => ({ default: m.BridgeQaPage })),
);
const DistributionPage = lazy(() =>
  import('@/pages/DistributionPage').then((m) => ({ default: m.DistributionPage })),
);
const SettingsPage = lazy(() =>
  import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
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
      case '/cases':
        return <CasesPage />;
      case '/studio':
        return <StudioPage />;
      case '/channels':
        return <ChannelsPage />;
      case '/bible':
        return <BiblePage />;
      case '/bridge':
        return <BridgeQaPage />;
      case '/distribution':
        return <DistributionPage />;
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
