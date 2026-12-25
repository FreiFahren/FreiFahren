import { createFileRoute, Outlet } from '@tanstack/react-router';

import { InstallBanner } from '@/components/install/install-banner';
import { LayerToggleButton } from '@/components/map/LayerToggleButton';
import { ReportButton } from '@/components/map/ReportButton';
import { ReportsOverviewButton } from '@/components/map/ReportsOverviewButton';
import { SettingsButton } from '@/components/map/SettingsButton';
import { StationSearch } from '@/components/map/StationSearch';
import { StatsPopUp } from '@/components/map/StatsPopUp';
import { RefreshNotification } from '@/components/RefreshNotification';
import { Toaster } from '@/components/toaster';
import { useLegalDisclaimerReview } from '@/lib/legal-disclaimer';
import { useOnboardingComplete } from '@/lib/onboarding';

function MapToasts() {
  const onboarded = useOnboardingComplete();
  const reviewingTerms = useLegalDisclaimerReview();
  if (!onboarded) return null;

  return (
    <>
      {!reviewingTerms && <Toaster className="z-25 col-start-2 row-start-2 min-w-0" />}
      <StatsPopUp />
      <RefreshNotification />
    </>
  );
}

export const Route = createFileRoute('/_map')({
  // Pathless layout — never the active leaf; its children declare their own flag.
  // The map instance lives at the app shell (PersistentMapView in __root); this layout
  // only holds the on-map controls and modals.
  staticData: { legalDisclaimer: false },
  component: () => (
    <>
      <div className="pt-safe-3 pointer-events-none fixed inset-x-0 top-0 z-30">
        <InstallBanner />
        {/* Search defines the first row. Keep notifications and controls in flow so
            they follow any change in the banner, safe area or search height. */}
        <div className="grid grid-cols-[1fr_minmax(0,auto)_1fr] grid-rows-[auto_1fr] items-start gap-x-2 gap-y-3 px-3 sm:grid-cols-[1fr_var(--container-md)_1fr]">
          <StationSearch />
          <SettingsButton />
          <MapToasts />
          <LayerToggleButton />
        </div>
      </div>
      <ReportsOverviewButton />
      <ReportButton />
      <Outlet />
    </>
  ),
});
