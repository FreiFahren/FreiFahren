import { Link } from '@tanstack/react-router';
import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { HOUR_MS, useReports } from '@/api/reports';
import { useMatchingReports } from '@/hooks/use-matching-reports';
import { reportKey, type ReportReference } from '@/lib/matching-reports';
import { track } from '@/lib/analytics';
import { Button } from '@freifahren/ui/button';
import { SectionHeading } from '@freifahren/ui/section-heading';
import { Route as ReportsRoute } from '@/routes/reports/stations';

import { NAMESPACE } from './Reports.i18n';
import { ReportRow } from './ReportRow';

export function MatchingReports({ report, viewId }: { report: ReportReference; viewId?: string }) {
  const { t } = useTranslation(NAMESPACE);
  const { matches, isPending, isError, refetch } = useMatchingReports(report);
  const { data: recentReports } = useReports({ mode: 'history', timeframeMs: HOUR_MS });
  const recentKeys = new Set((recentReports ?? []).map((recentReport) => reportKey(recentReport)));
  const viewed = useRef(false);
  const loaded = useRef(false);
  const matchCount = matches.length;

  useEffect(() => {
    if (viewed.current) return;
    viewed.current = true;
    track('matching_reports_list_viewed', {
      view_id: viewId ?? null,
      source: viewId ? 'report' : 'direct',
    });
  }, [viewId]);

  useEffect(() => {
    if (isPending || loaded.current) return;
    loaded.current = true;
    let outcome: 'matches' | 'empty' | 'error' = 'empty';
    if (isError) outcome = 'error';
    else if (matchCount > 0) outcome = 'matches';
    track('matching_reports_list_loaded', {
      view_id: viewId ?? null,
      outcome,
      match_count: matchCount,
    });
  }, [viewId, isPending, isError, matchCount]);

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
        {matches.map(({ report: matchingReport }, index) => (
          <ReportRow
            key={reportKey(matchingReport)}
            report={matchingReport}
            recent={recentKeys.has(reportKey(matchingReport))}
            onSelect={() =>
              track('matching_reports_report_selected', {
                view_id: viewId ?? null,
                match_count: matchCount,
                row_index: index + 1,
                report_age_minutes: Math.max(
                  0,
                  Math.round((Date.now() - Date.parse(matchingReport.timestamp)) / 60_000),
                ),
              })
            }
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
