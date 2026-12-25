import { createFileRoute, Outlet, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { queryClient } from '@/api/queryClient';
import { DAY_MS, HOUR_MS, reportsQueryOptions, useReports } from '@/api/reports';
import { linesQueryOptions, stationsQueryOptions } from '@/api/transit';
import { FeedbackButton } from '@/components/feedback/FeedbackButton';
import { NotificationPrompt } from '@/components/notifications/notification-prompt';
import { ReportsTabBar } from '@/components/reports/ReportsTabBar';
import { NAMESPACE } from '@/components/reports/Reports.i18n';
import { FullScreenPage } from '@/components/templates/full-screen-page';
import { PageHeader } from '@/components/templates/PageHeader';
import { Toaster } from '@/components/toaster';
import { track } from '@/lib/analytics';

export const Route = createFileRoute('/reports')({
  staticData: { legalDisclaimer: false },
  // Prefetch what this section renders (the day window + stations + lines). Runs for any reports
  // tab on preload (it's the shared layout). Fire-and-forget so it never blocks the transition;
  // already-cached queries are no-ops. Covers all tabs, so they need no loader of their own.
  loader: () => {
    void queryClient.prefetchQuery(
      reportsQueryOptions({ mode: 'history', fromAgo: HOUR_MS, toAgo: 0 }),
    );
    void queryClient.prefetchQuery(
      reportsQueryOptions({ mode: 'history', fromAgo: DAY_MS, toAgo: HOUR_MS }),
    );
    void queryClient.prefetchQuery(stationsQueryOptions());
    void queryClient.prefetchQuery(linesQueryOptions());
  },
  component: ReportsOverviewLayout,
});

function ReportsOverviewLayout() {
  const { t } = useTranslation(NAMESPACE);
  const navigate = useNavigate();
  const { data: reports } = useReports({ mode: 'history', timeframeMs: DAY_MS });

  // One open event per visit, fired once the count is known (so report_count is the real figure
  // shown, not 0 before the prefetch resolves). The ref guards against re-firing on data refetch.
  const openTracked = useRef(false);
  useEffect(() => {
    if (openTracked.current || reports === undefined) return;
    openTracked.current = true;
    track('reports_overview_opened', { report_count: reports.length });
  }, [reports]);

  return (
    <FullScreenPage>
      <PageHeader
        title={t('title')}
        onBack={() => navigate({ to: '/' })}
        action={
          <FeedbackButton
            source="reports_overview"
            size="xs"
            className="text-muted-foreground hover:text-foreground"
          />
        }
      />
      <Toaster className="top-safe-18 pointer-events-none absolute inset-x-4 z-10" />
      <NotificationPrompt reports={reports} />
      <div className="flex items-baseline gap-2 px-4 pt-2 pb-4">
        <span className="font-heading text-3xl font-semibold">{reports?.length ?? 0}</span>
        <span className="text-muted-foreground text-sm">{t('summaryCount')}</span>
      </div>
      <ReportsTabBar />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Outlet />
      </div>
    </FullScreenPage>
  );
}
