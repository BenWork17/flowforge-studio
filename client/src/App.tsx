import React, { Suspense, lazy } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import { useRoute } from '@/lib/router';
import { CasesPage } from '@/pages/CasesPage';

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
    <div className="flex h-full items-center justify-center bg-[#FEF3C7] p-10 text-xs font-medium text-[#78716C]">
      <div className="flex items-center gap-2.5 rounded-[8px] border border-[#E7E5E4] bg-[#FFFBEB] px-4 py-2.5 shadow-[0_2px_8px_rgba(146,64,14,0.08)]">
        <span className="h-2 w-2 animate-pulse rounded-full bg-[#92400E]" />
        <span>Đang tải màn hình Studio...</span>
      </div>
    </div>
  );
}

export function App(): React.ReactElement {
  const route = useRoute();

  const renderPage = (): React.ReactElement => {
    switch (route.path) {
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
        return <CasesPage />;
    }
  };

  return (
    <AppShell>
      <Suspense fallback={<RouteLoader />}>{renderPage()}</Suspense>
    </AppShell>
  );
}

export default App;
