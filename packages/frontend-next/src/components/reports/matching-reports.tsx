import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { HOUR_MS, useReports } from '@/api/reports';
import { useMatchingReports } from '@/hooks/use-matching-reports';
import { reportKey, type ReportReference } from '@/lib/matching-reports';
import { Button } from '@freifahren/ui/button';
import { SectionHeading } from '@freifahren/ui/section-heading';
import { Route as ReportsRoute } from '@/routes/reports/stations';

import { NAMESPACE } from './Reports.i18n';
import { ReportRow } from './ReportRow';

export function MatchingReports({ report }: { report: ReportReference }) {
  const { t } = useTranslation(NAMESPACE);
  const { matches, isPending, isError, refetch } = useMatchingReports(report);
  const { data: recentReports } = useReports({ mode: 'history', timeframeMs: HOUR_MS });
  const recentKeys = new Set((recentReports ?? []).map((recentReport) => reportKey(recentReport)));

  let content: ReactNode;
  if (isPending) {
    content = (
      <p className="text-muted-foreground px-4 py-6 text-sm" role="status">
        {t('loadingMatching')}
      </p>
    );
  } else if (isError) {
    content = (
      <div className="space-y-3 px-4 py-6" role="alert">
        <p className="text-sm">{t('matchingError')}</p>
        <Button variant="outline" onClick={() => void refetch()}>
          {t('retry')}
        </Button>
      </div>
    );
  } else if (matches.length === 0) {
    content = <p className="text-muted-foreground px-4 py-6 text-sm">{t('emptyMatching')}</p>;
  } else {
    content = (
      <ul>
        {matches.map(({ report: matchingReport }) => (
          <ReportRow
            key={reportKey(matchingReport)}
            report={matchingReport}
            recent={recentKeys.has(reportKey(matchingReport))}
          />
        ))}
      </ul>
    );
  }

  return (
    <section>
      <div className="border-border/60 flex items-center justify-between gap-4 border-b px-4 py-3">
        <SectionHeading>{t('matchingTitle')}</SectionHeading>
        <Button asChild variant="outline" size="sm">
          <Link to={ReportsRoute.to} search={{}}>
            {t('clearMatching')}
          </Link>
        </Button>
      </div>
      {content}
    </section>
  );
}
