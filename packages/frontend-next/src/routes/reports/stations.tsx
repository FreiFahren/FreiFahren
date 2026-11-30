import { createFileRoute } from '@tanstack/react-router';

import { MatchingReports } from '@/components/reports/matching-reports';
import { ReportsList } from '@/components/reports/ReportsList';
import { parseReportReference, reportKey, type ReportReference } from '@/lib/matching-reports';

export const Route = createFileRoute('/reports/stations')({
  staticData: { legalDisclaimer: true },
  validateSearch: (
    search: Record<string, unknown>,
  ): { lineName?: string; matchingReport?: ReportReference; matchingViewId?: string } => ({
    lineName: typeof search.lineName === 'string' ? search.lineName : undefined,
    matchingReport: parseReportReference(search.matchingReport),
    matchingViewId:
      typeof search.matchingViewId === 'string' &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(search.matchingViewId)
        ? search.matchingViewId
        : undefined,
  }),
  component: ReportsPage,
});

function ReportsPage() {
  const { matchingReport, matchingViewId } = Route.useSearch();
  return matchingReport === undefined ? (
    <ReportsList />
  ) : (
    <MatchingReports
      key={`${reportKey(matchingReport)}:${matchingViewId ?? 'direct'}`}
      report={matchingReport}
      viewId={matchingViewId}
    />
  );
}
