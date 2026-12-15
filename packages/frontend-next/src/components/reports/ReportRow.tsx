import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import { cn } from '@freifahren/ui/cn';
import { type CSSProperties, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';

import { formatElapsed, type Report } from '@/api/reports';
import { useLines, useStations } from '@/api/transit';
import { track } from '@/lib/analytics';
import { selectionTap } from '@/lib/haptics';
import { useNow } from '@/hooks/useNow';
import { isReportLive, REPORT_RECOMPUTE_INTERVAL_MS } from '@/lib/report-decay';
import type { ReportReference } from '@/lib/matching-reports';
import { LineBadge } from '@/components/transit/LineBadge';
import { Route as ReportDetailRoute } from '@/routes/_map/reports/$stationId';
import { Route as StationRoute } from '@/routes/_map/station/$stationId';
import { Route as ReportsRoute } from '@/routes/reports/stations';

import { NAMESPACE } from './Reports.i18n';

export function ReportRow({
  report,
  compact = false,
  source = 'reports_list',
  matchingReport,
  onSelect,
  ref,
  style,
  dataIndex,
}: {
  report: Pick<
    Report,
    'stationId' | 'lineId' | 'directionId' | 'timestamp' | 'expiresAt' | 'isPredicted'
  >;
  compact?: boolean;
  source?: 'reports_list' | 'report';
  matchingReport?: { report: ReportReference; viewId: string };
  onSelect?: () => void;
  // Optional hooks so the row can be positioned by a virtualizer (absolute style + measure ref).
  ref?: Ref<HTMLLIElement>;
  style?: CSSProperties;
  dataIndex?: number;
}) {
  const { t } = useTranslation(NAMESPACE);
  const now = useNow(REPORT_RECOMPUTE_INTERVAL_MS);
  const { data: lines } = useLines();
  const { data: stations } = useStations();

  const lineName = report.lineId
    ? lines?.find((line) => line.id === report.lineId)?.key
    : undefined;
  const stationName = stations?.[report.stationId]?.name;
  const directionName = report.directionId ? stations?.[report.directionId]?.name : undefined;

  const content = (
    <>
      <div className="flex items-center gap-3">
        {lineName && (
          <LineBadge lineKey={lineName} className={compact ? 'h-5 w-8 px-1' : undefined} />
        )}
        <span className={cn('min-w-0 flex-1 truncate', compact ? 'text-sm' : 'text-base')}>
          {stationName}
        </span>
        <span className={cn('text-muted-foreground shrink-0', compact ? 'text-xs' : 'text-sm')}>
          {formatElapsed(report.timestamp, t)}
        </span>
        <ChevronRight
          className={cn('text-muted-foreground shrink-0', compact ? 'size-3.5' : 'size-4')}
        />
      </div>
      {!compact && directionName && (
        <p className="text-muted-foreground text-sm">{t('direction', { name: directionName })}</p>
      )}
    </>
  );

  const trackSelection = (opensStationDetail: boolean) => {
    onSelect?.();
    selectionTap();
    track('report_row_selected', {
      report_age_minutes: report.isPredicted
        ? null
        : Math.round((Date.now() - new Date(report.timestamp).getTime()) / 60000),
      has_line: report.lineId !== null,
      has_direction: report.directionId !== null,
    });
    if (opensStationDetail) track('station_selected', { source });
  };

  const rowClassName = cn(
    'flex flex-col gap-1 px-4',
    compact ? 'hover:bg-muted/70 min-h-9 py-1.5' : 'py-3',
  );
  let link: ReactNode;
  if (matchingReport !== undefined) {
    link = (
      <Link
        to={ReportsRoute.to}
        search={{ matchingReport: matchingReport.report, matchingViewId: matchingReport.viewId }}
        className={rowClassName}
        onClick={() => trackSelection(false)}
      >
        {content}
      </Link>
    );
  } else if (isReportLive(report, now)) {
    link = (
      <Link
        to={ReportDetailRoute.to}
        params={{ stationId: report.stationId }}
        className={rowClassName}
        onClick={() => trackSelection(false)}
      >
        {content}
      </Link>
    );
  } else {
    link = (
      <Link
        to={StationRoute.to}
        params={{ stationId: report.stationId }}
        className={rowClassName}
        onClick={() => trackSelection(true)}
      >
        {content}
      </Link>
    );
  }

  return (
    <li
      ref={ref}
      data-index={dataIndex}
      style={style}
      className={compact ? undefined : 'border-border/60 border-b'}
    >
      {link}
    </li>
  );
}
