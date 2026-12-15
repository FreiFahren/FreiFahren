import type { Report } from '@/api/reports';
import type { Line } from '@/api/transit';

export function filterReportsByLine(
  reports: Report[],
  lines: Line[] | undefined,
  lineKey: string | undefined,
): Report[] {
  if (!lineKey || !lines) return reports;

  const variants = lines.filter((line) => line.key === lineKey);
  const lineIds = new Set(variants.map((line) => line.id));
  const stationIds = new Set(variants.flatMap((line) => line.stations));

  return reports.filter(
    (report) =>
      (report.lineId !== null && lineIds.has(report.lineId)) ||
      (report.lineId === null && stationIds.has(report.stationId)),
  );
}
