import { BadgeCheck, Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@freifahren/ui/button';
import { NAMESPACE } from '@/components/map/ReportDetail.i18n';
import { track, type MatchingReportsContext } from '@/lib/analytics';
import { reportKey, type MatchingReport, type ReportReference } from '@/lib/matching-reports';

import { ReportRow } from './ReportRow';

function context(
  report: ReportReference,
  matches: MatchingReport[],
  viewId: string,
): MatchingReportsContext {
  const kinds = new Set(matches.map((match) => match.kind));
  let kind: MatchingReportsContext['match_kind'] = 'mixed';
  if (kinds.size === 1) kind = kinds.has('same_station') ? 'same_station' : 'direction';
  return {
    view_id: viewId,
    match_count: matches.length,
    match_kind: kind,
    report_age_minutes: Math.max(
      0,
      Math.round((Date.now() - Date.parse(report.timestamp)) / 60_000),
    ),
  };
}

export function MatchingReportsDisclosure({
  report,
  matches,
}: {
  report: ReportReference;
  matches: MatchingReport[];
}) {
  const { t } = useTranslation(NAMESPACE);
  const { stationId, timestamp, lineId, directionId } = report;
  const [viewId] = useState(() => crypto.randomUUID());
  const shown = useRef(false);
  const summaryRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const summary = summaryRef.current;
    if (!summary || shown.current) return;
    let visible = false;
    const recordShown = () => {
      if (!visible || document.visibilityState !== 'visible' || shown.current) return;
      shown.current = true;
      track('matching_reports_shown', context(report, matches, viewId));
    };
    const observer = new IntersectionObserver(
      (entries) => {
        visible = entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.5);
        recordShown();
      },
      { threshold: 0.5 },
    );
    observer.observe(summary);
    document.addEventListener('visibilitychange', recordShown);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', recordShown);
    };
  }, [report, matches, viewId]);

  return (
    <details
      className="group/support"
      onToggle={(event) => {
        if (!event.currentTarget.open) return;
        const properties = context(report, matches, viewId);
        if (!shown.current) {
          shown.current = true;
          track('matching_reports_shown', properties);
        }
        track('matching_reports_opened', properties);
      }}
    >
      <Button
        asChild
        variant="ghost"
        className="text-muted-foreground hover:text-foreground min-h-9 w-full justify-between gap-4 px-4 py-1 text-xs font-normal"
      >
        <summary
          ref={summaryRef}
          className="cursor-pointer list-none [&::-webkit-details-marker]:hidden"
        >
          <span className="flex items-center gap-1.5">
            <BadgeCheck className="text-ok size-4 shrink-0" aria-hidden />
            <span>{t('matchingReports')}</span>
          </span>
          <span className="flex items-center gap-1.5">
            {t('supportingCount', { count: matches.length })}
            <Plus className="size-3.5 shrink-0 group-open/support:hidden" aria-hidden />
            <Minus className="hidden size-3.5 shrink-0 group-open/support:block" aria-hidden />
          </span>
        </summary>
      </Button>
      <ul>
        {matches.slice(0, 3).map(({ report: matchingReport }) => (
          <ReportRow
            key={reportKey(matchingReport)}
            report={matchingReport}
            recent={false}
            compact
            source="report"
            matchingReport={{ report: { stationId, timestamp, lineId, directionId }, viewId }}
            onSelect={() =>
              track('matching_reports_link_clicked', context(report, matches, viewId))
            }
          />
        ))}
      </ul>
    </details>
  );
}
