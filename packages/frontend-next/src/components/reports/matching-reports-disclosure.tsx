import { BadgeCheck, Minus, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@freifahren/ui/button';
import { NAMESPACE } from '@/components/map/ReportDetail.i18n';
import { reportKey, type MatchingReport, type ReportReference } from '@/lib/matching-reports';

import { ReportRow } from './ReportRow';

export function MatchingReportsDisclosure({
  report,
  matches,
}: {
  report: ReportReference;
  matches: MatchingReport[];
}) {
  const { t } = useTranslation(NAMESPACE);
  const { stationId, timestamp, lineId, directionId } = report;

  return (
    <details className="group/support">
      <Button
        asChild
        variant="ghost"
        className="text-muted-foreground hover:text-foreground min-h-9 w-full justify-between gap-4 px-4 py-1 text-xs font-normal"
      >
        <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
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
            matchingReport={{ stationId, timestamp, lineId, directionId }}
          />
        ))}
      </ul>
    </details>
  );
}
