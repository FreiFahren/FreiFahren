import { createFileRoute } from '@tanstack/react-router';

import { MatchingReports } from '@/components/reports/matching-reports';
import { ReportsList } from '@/components/reports/ReportsList';
import { parseReportReference, type ReportReference } from '@/lib/matching-reports';

export const Route = createFileRoute('/reports/stations')({
  staticData: { legalDisclaimer: true },
  validateSearch: (
    search: Record<string, unknown>,
  ): { lineName?: string; matchingReport?: ReportReference } => ({
    lineName: typeof search.lineName === 'string' ? search.lineName : undefined,
    matchingReport: parseReportReference(search.matchingReport),
  }),
  component: ReportsPage,
});

function ReportsPage() {
  const { matchingReport } = Route.useSearch();
  return matchingReport === undefined ? (
    <ReportsList />
  ) : (
    <MatchingReports report={matchingReport} />
  );
}
