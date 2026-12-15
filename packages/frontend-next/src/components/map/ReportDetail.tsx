import { Link } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, MapPin } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { lineInsightsQueryOptions, stationInsightsQueryOptions } from '@/api/insights';
import { formatElapsed, useReports, useStationReportCount } from '@/api/reports';
import { type Station, useLines, useStations, useStationDistance } from '@/api/transit';
import { LineBadge } from '@/components/transit/LineBadge';
import { MatchingReportsDisclosure } from '@/components/reports/matching-reports-disclosure';
import { CardContent } from '@freifahren/ui/card';
import { useGeolocation } from '@/contexts/Geolocation.context';
import { useModalViewDuration } from '@/hooks/useModalViewDuration';
import { useMatchingReports } from '@/hooks/use-matching-reports';
import { useNow } from '@/hooks/useNow';
import { isReportLive, REPORT_RECOMPUTE_INTERVAL_MS } from '@/lib/report-decay';
import { reportKey, type ReportReference } from '@/lib/matching-reports';
import { track } from '@/lib/analytics';
import { currentCity } from '@/lib/city';
import { Route as LineDetailRoute } from '@/routes/_map/line/$lineName';
import { Route as StationRoute } from '@/routes/_map/station/$stationId';

import { DetailCard } from './DetailCard';
import { NAMESPACE } from './ReportDetail.i18n';
import { SocialLinks } from './SocialLinks';

type ReportDetailProps = {
  station: Station;
  onClose: () => void;
};

// Telegram group the reports are synced with.
const REPORTS_GROUP_HANDLE = currentCity.community.telegramHandle;

function ReportMatchingReports({ report }: { report: ReportReference }) {
  const { matches } = useMatchingReports(report);
  return matches.length > 0 ? (
    <CardContent className="px-0">
      <MatchingReportsDisclosure report={report} matches={matches} />
    </CardContent>
  ) : null;
}

export function ReportDetail({ station, onClose }: ReportDetailProps) {
  const { t } = useTranslation(NAMESPACE);
  const queryClient = useQueryClient();
  useModalViewDuration('report');
  const { data: reports } = useReports({ mode: 'live' });
  const now = useNow(REPORT_RECOMPUTE_INTERVAL_MS);
  const { data: lines } = useLines();
  const { data: stations } = useStations();
  const { data: numberOfReports } = useStationReportCount(station.id);
  const { position, status } = useGeolocation();
  // Stations between the user's nearest station and this report; absent until location is shared
  // and the lookup resolves (and stays absent if the backend can't route between them).
  const { data: stationDistance } = useStationDistance(station.id, position);

  const report = (reports ?? [])
    .filter((r) => r.stationId === station.id && isReportLive(r, now))
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0];

  const lineName = report?.lineId
    ? lines?.find((line) => line.id === report.lineId)?.key
    : undefined;
  const directionName = report?.directionId ? stations?.[report.directionId]?.name : undefined;

  useEffect(() => {
    void queryClient.prefetchQuery(stationInsightsQueryOptions(station.id));
  }, [queryClient, station.id]);

  useEffect(() => {
    if (!lineName) return;
    void queryClient.prefetchQuery(lineInsightsQueryOptions(lineName));
  }, [lineName, queryClient]);

  return (
    <DetailCard
      title={
        <Link
          to={StationRoute.to}
          params={{ stationId: station.id }}
          className="inline-flex items-center gap-0.5 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2"
          aria-label={t('openStationDetails', { station: station.name })}
          onClick={() => track('station_selected', { source: 'report' })}
        >
          {station.name}
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      }
      closeLabel={t('close')}
      onClose={onClose}
    >
      {lineName ? (
        <CardContent className="px-0">
          <Link
            to={LineDetailRoute.to}
            params={{ lineName }}
            search={{ source: 'report' }}
            className="hover:bg-muted/70 focus-visible:ring-ring flex items-center gap-2 px-4 py-2 outline-none focus-visible:ring-2"
          >
            <LineBadge lineKey={lineName} />
            {directionName && <span className="text-sm font-semibold">{directionName}</span>}
            <ChevronRight className="text-muted-foreground ml-auto size-4 shrink-0" aria-hidden />
          </Link>
        </CardContent>
      ) : (
        directionName && (
          <CardContent className="flex items-center gap-2">
            <span className="text-sm font-semibold">{directionName}</span>
          </CardContent>
        )
      )}
      <CardContent className="text-muted-foreground space-y-1 text-sm">
        <div className="flex items-center justify-between gap-4">
          {report && <p>{formatElapsed(report.timestamp, t)}</p>}
          {numberOfReports !== undefined && numberOfReports > 0 && (
            <p className="ml-auto">{t('weeklyReports', { count: numberOfReports })}</p>
          )}
        </div>
        {(position || status === 'loading') && (
          <p className="flex min-h-5 items-center gap-1">
            {stationDistance !== undefined && (
              <>
                <MapPin className="size-3.5 shrink-0" aria-hidden />
                {stationDistance <= 1
                  ? t('oneStationAway')
                  : t('stationsAway', { count: stationDistance })}
              </>
            )}
          </p>
        )}
      </CardContent>
      {report && !report.isPredicted && !report.optimisticId && (
        <ReportMatchingReports key={reportKey(report)} report={report} />
      )}
      <CardContent className="text-muted-foreground flex items-end justify-between gap-3 text-xs">
        <div className="space-y-0.5">
          <p>{t('inviteText')}</p>
          {REPORTS_GROUP_HANDLE && <p>{t('syncText', { group: REPORTS_GROUP_HANDLE })}</p>}
        </div>
        <SocialLinks appearance="inline" className="-mr-2 shrink-0" />
      </CardContent>
    </DetailCard>
  );
}
