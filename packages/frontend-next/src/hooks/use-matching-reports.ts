import { useQueryClient } from '@tanstack/react-query';

import { DAY_MS, reportsQueryKey, useReports, type Report } from '@/api/reports';
import { useLines, useSegments } from '@/api/transit';
import {
  findMatchingReports,
  isRecentMatchingReport,
  reportKey,
  type ReportReference,
} from '@/lib/matching-reports';
import { REPORT_RECOMPUTE_INTERVAL_MS } from '@/lib/report-decay';
import { useNow } from '@/hooks/useNow';

function matchingCandidates(
  live: readonly Report[],
  history: readonly Report[],
  reference: ReportReference,
): Report[] {
  const candidates = new Map<string, Report>();
  for (const report of history) {
    if (isRecentMatchingReport(reference, report)) candidates.set(reportKey(report), report);
  }
  for (const report of live) candidates.set(reportKey(report), report);
  return [...candidates.values()];
}

export function useMatchingReports(reference: ReportReference) {
  const queryClient = useQueryClient();
  const live = useReports({ mode: 'live' });
  const history = useReports({ mode: 'history', timeframeMs: DAY_MS });
  const now = useNow(REPORT_RECOMPUTE_INTERVAL_MS);
  const lines = useLines();
  const segments = useSegments();
  const target = live.data?.find(
    (report) =>
      !report.isPredicted && !report.optimisticId && reportKey(report) === reportKey(reference),
  );
  const matches =
    target && live.data && lines.data && segments.data
      ? findMatchingReports(
          target,
          matchingCandidates(live.data, history.data ?? [], reference),
          lines.data,
          segments.data.features.map((segment) => segment.properties),
          now,
        )
      : [];
  return {
    matches,
    isPending:
      live.isLoading ||
      lines.isPending ||
      segments.isPending ||
      (history.isLoading && matches.length === 0),
    isError:
      (live.isError && live.data === undefined) ||
      (history.isError && !history.hasCompleteData && matches.length === 0) ||
      (lines.isError && lines.data === undefined) ||
      (segments.isError && segments.data === undefined),
    refetch: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: reportsQueryKey }),
        lines.refetch(),
        segments.refetch(),
      ]),
  };
}
