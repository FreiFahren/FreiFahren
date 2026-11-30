import { useQueryClient } from '@tanstack/react-query';

import { DAY_MS, reportsQueryKey, useReports } from '@/api/reports';
import { useLines, useSegments } from '@/api/transit';
import { findMatchingReports, reportKey, type ReportReference } from '@/lib/matching-reports';

export function useMatchingReports(reference: ReportReference) {
  const queryClient = useQueryClient();
  const history = useReports({ mode: 'history', timeframeMs: DAY_MS });
  const lines = useLines();
  const segments = useSegments();
  const target = history.data?.find(
    (report) =>
      !report.isPredicted && !report.optimisticId && reportKey(report) === reportKey(reference),
  );
  const matches =
    target && history.data && lines.data && segments.data
      ? findMatchingReports(
          target,
          history.data,
          lines.data,
          segments.data.features.map((segment) => segment.properties),
        )
      : [];
  return {
    matches,
    isPending: history.isLoading || lines.isPending || segments.isPending,
    isError:
      (history.isError && !history.hasCompleteData) ||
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
